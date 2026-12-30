#requires -Version 5.1
[CmdletBinding()]
param(
    # For a newer trusted archive, supply its independently verified SHA-256.
    [ValidatePattern('^[a-fA-F0-9]{64}$')]
    [string]$ExpectedBackupSha256 = '61C2A395F6C6B6585881A9FB47813E0888C90F5A83912AAA664307D9FDE61C52'
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = 'C:\Projects\mana-nela-siri-integration'
if ($PSScriptRoot -ne "$root\scripts") { throw 'Unexpected workspace.' }
$branch = git -C $root branch --show-current
if ($LASTEXITCODE -ne 0 -or $branch -cne 'integration/mns-full-stack') { throw 'Unexpected branch.' }

function Get-ByteDigest([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-', '') }
    finally { $sha.Dispose() }
}

$latest = Get-ChildItem -LiteralPath "$root\_backups" -Directory |
    Where-Object { $_.Name -cmatch '^admin-push-\d{8}-\d{6}$' } |
    Sort-Object Name -Descending | Select-Object -First 1
if (!$latest) { throw 'No timestamped admin-push backup found.' }
$file = Get-Item -LiteralPath (Join-Path $latest.FullName 'mns-integration.dump')
if (($latest.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 64) {
    throw 'Invalid archive path or size.'
}
# Read once. Validation and restore must consume exactly the same bytes.
$archive = [IO.File]::ReadAllBytes($file.FullName)
if ([Text.Encoding]::ASCII.GetString($archive,0,5) -cne 'PGDMP' -or
    (Get-ByteDigest $archive) -ne $ExpectedBackupSha256) {
    throw 'Unexpected archive format or SHA-256. Verify the newest backup independently.'
}
$migration = [IO.File]::ReadAllText("$root\backend\prisma\migrations\20261230120000_admin_push\migration.sql").Replace("`r`n","`n").Trim()
if ((Get-ByteDigest ([Text.Encoding]::UTF8.GetBytes($migration))) -ne
    'd233cdd18fb91bfc64875a6f0733155aa904d9a99075ff061fda36cc0d9f7d4d') {
    throw 'Pending migration changed. Review it before updating its digest.'
}

$dockerPath = (Get-Command docker.exe -CommandType Application).Source
# No caller environment changes. Use the local Windows pipe and container socket
# only. Never echo Docker output, database errors, archive data or fixture values.
function Invoke-LocalDocker {
    param([string]$Stage, [string[]]$Arguments, [byte[]]$Payload)
    foreach ($word in $Arguments) {
        if ($word -cnotmatch '^[a-zA-Z0-9_./:=,{}-]+$') { throw "Unsafe argument at $Stage." }
    }
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $dockerPath
    $info.Arguments = '--host=npipe:////./pipe/docker_engine ' + ($Arguments -join ' ')
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($key in 'DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH') {
        $info.EnvironmentVariables.Remove($key)
    }
    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $info
    try {
        if (!$proc.Start()) { throw 'Start failed.' }
        $stdout = $proc.StandardOutput.ReadToEndAsync()
        $stderr = $proc.StandardError.ReadToEndAsync()
        if ($null -ne $Payload) {
            $proc.StandardInput.BaseStream.Write($Payload,0,$Payload.Length)
        }
        $proc.StandardInput.Close()
        $proc.WaitForExit()
        $result = $stdout.GetAwaiter().GetResult()
        $diagnostic = $stderr.GetAwaiter().GetResult()
        if ($proc.ExitCode -ne 0 -or $diagnostic.Trim()) { throw 'Command failed.' }
        return $result.Trim()
    } catch {
        throw "Acceptance stopped at $Stage. Raw output suppressed for privacy."
    } finally { $proc.Dispose() }
}

$containerId = Invoke-LocalDocker 'container lookup' @('inspect','--type=container','--format={{.Id}}','mns-integration-postgres')
if ($containerId -cnotmatch '^[a-f0-9]{64}$') { throw 'Unexpected container ID.' }
$user = Invoke-LocalDocker 'local role lookup' @('exec',$containerId,'printenv','POSTGRES_USER')
if ($user -cnotmatch '^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$') { throw 'Unexpected local role.' }
$exec = @('exec','-i','--user=postgres',$containerId,'env','-i','PATH=/usr/local/bin:/usr/bin:/bin','LC_ALL=C')
$connection = @('-w','-h','/var/run/postgresql','-p','5432','-U',$user)
$toc = Invoke-LocalDocker 'archive inventory' ($exec + @('pg_restore','--list')) $archive
if ($toc -cnotmatch '(?m)^;\s+dbname: mns_integration\s*$' -or
    $toc -cmatch 'TABLE public Push(Device|Delivery)\s' -or
    $toc -cnotmatch 'VIEW public VerifiedPaidAllocation ' -or
    $toc -cnotmatch 'TRIGGER public OrderPaymentAllocation paid_notice_insert ') {
    throw 'Incorrect source database or migration baseline.'
}
foreach ($table in 'Order','OrderItem','Product','ProductVariant','Payment','PaymentCapture',
    'OrderPaymentAllocation','NotificationLog','NoticeRead','AdminSession','AdminUser','_prisma_migrations') {
    if (!$toc.Contains("TABLE DATA public $table ")) { throw "Backup lacks $table data inventory." }
}
$null = Invoke-LocalDocker 'full archive decode' ($exec + @('pg_restore','--exit-on-error','--file=/dev/null')) $archive
Write-Host "Validated $($latest.Name) archive and reviewed migration digest."

# No user-supplied destination, --create, --clean, DROP, or existing database fallback.
$database = 'mns_push_accept_' + [Guid]::NewGuid().ToString('N')
if ($database -cnotmatch '^mns_push_accept_[0-9a-f]{32}$') { throw 'Invalid scratch name.' }
Write-Host "Reserved inspection name: $database"
$null = Invoke-LocalDocker 'fresh database creation' ($exec + @('createdb') + $connection +
    @('--maintenance-db=postgres','--template=template0',$database))
$psql = $exec + @('psql') + $connection + @('-X','-qAt','-v','ON_ERROR_STOP=1','-d',$database)
$guard = "DO 'BEGIN IF current_database() <> ''$database'' THEN RAISE EXCEPTION ''Wrong database''; END IF; END';"
$null = Invoke-LocalDocker 'destination guard' $psql ([Text.Encoding]::UTF8.GetBytes($guard))
$null = Invoke-LocalDocker 'atomic restore' ($exec + @('pg_restore') + $connection +
    @('--exit-on-error','--single-transaction','--no-owner','--no-privileges','-d',$database)) $archive
Write-Host 'Restored isolated copy. The database will be retained even if a check fails.'

function Invoke-ScratchSql([string]$Stage, [string]$Sql) {
    $batch = $guard + [Environment]::NewLine + $Sql
    return Invoke-LocalDocker $Stage $psql ([Text.Encoding]::UTF8.GetBytes($batch))
}

# Order-independent multiset fingerprints include duplicates and empty tables.
# Only compare hashes in memory. Never display row values or hashes.
$snapshot = @'
BEGIN ISOLATION LEVEL REPEATABLE READ;
CREATE TEMP TABLE totals (tbl text, n bigint, digest text) ON COMMIT DROP;
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public'
           AND tablename NOT IN ('PushDevice','PushDelivery')
  LOOP
    EXECUTE format($q$
      INSERT INTO totals SELECT %L, count(*),
        md5(string_agg(h, '' ORDER BY h COLLATE "C"))
      FROM (SELECT md5(to_jsonb(r)::text) AS h FROM public.%I AS r) rows_to_check
    $q$,t,t);
  END LOOP;
END $$;
SELECT tbl,n,digest FROM totals ORDER BY tbl COLLATE "C";
COMMIT;
'@
$before = Invoke-ScratchSql 'baseline fingerprints' $snapshot
if (!$before -or $before -cnotmatch '(?m)^Order\|' -or $before -cnotmatch '(?m)^Product\|') {
    throw 'Missing business baseline.'
}
$null = Invoke-ScratchSql 'pending migration' $migration

$catalog = @'
DO $$
DECLARE r record;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='PushDevice')
     OR NOT EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename='PushDelivery')
     OR EXISTS (SELECT FROM "PushDevice") OR EXISTS (SELECT FROM "PushDelivery")
  THEN RAISE EXCEPTION 'Expected two empty push tables'; END IF;

  FOR r IN SELECT * FROM (VALUES
    ('PushDevice','PushDevice_pkey','id',true,true),
    ('PushDevice','PushDevice_endpoint_key','endpoint',true,false),
    ('PushDevice','PushDevice_adminId_idx','adminId',false,false),
    ('PushDelivery','PushDelivery_pkey','notice,device',true,true),
    ('PushDelivery','PushDelivery_due_idx','due',false,false),
    ('PushDelivery','PushDelivery_device_idx','device',false,false)
  ) AS spec(tbl,idx,cols,uniq,pk) LOOP
    IF NOT EXISTS (
      SELECT FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
      WHERE i.indrelid=to_regclass(format('public.%I',r.tbl)) AND c.relname=r.idx
        AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL
        AND i.indisprimary=r.pk AND i.indisunique=r.uniq
        AND (SELECT string_agg(a.attname,',' ORDER BY k.pos)
             FROM unnest(i.indkey) WITH ORDINALITY k(num,pos)
             JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num)=r.cols
    ) THEN RAISE EXCEPTION 'Invalid index'; END IF;
  END LOOP;

  FOR r IN SELECT * FROM (VALUES
    ('PushDevice','adminId','AdminUser'),
    ('PushDelivery','notice','NotificationLog'),
    ('PushDelivery','device','PushDevice')
  ) AS spec(tbl,col,parent) LOOP
    IF NOT EXISTS (
      SELECT FROM pg_constraint f
      JOIN pg_attribute a ON a.attrelid=f.conrelid AND f.conkey=ARRAY[a.attnum]
      JOIN pg_attribute b ON b.attrelid=f.confrelid AND f.confkey=ARRAY[b.attnum]
      WHERE f.contype='f' AND f.convalidated AND f.confdeltype='c'
        AND f.conrelid=to_regclass(format('public.%I',r.tbl)) AND a.attname=r.col
        AND f.confrelid=to_regclass(format('public.%I',r.parent)) AND b.attname='id'
    ) THEN RAISE EXCEPTION 'Invalid cascade'; END IF;
  END LOOP;

  FOR r IN SELECT * FROM (VALUES
    ('NotificationLog','push_paid','enqueue_admin_push',5),
    ('AdminUser','push_revoke','revoke_admin_push',17),
    ('OrderPaymentAllocation','paid_notice_insert','paid_notice_after_allocation',5)
  ) AS spec(tbl,trg,fn,flags) LOOP
    IF NOT EXISTS (
      SELECT FROM pg_trigger t WHERE t.tgrelid=to_regclass(format('public.%I',r.tbl))
        AND t.tgname=r.trg AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal
        AND t.tgtype=r.flags AND t.tgfoid=to_regprocedure(format('public.%I()',r.fn))
    ) THEN RAISE EXCEPTION 'Invalid row trigger'; END IF;
  END LOOP;
END $$;
'@
$null = Invoke-ScratchSql 'catalog validation' $catalog
Write-Host 'Verified tables, indexes, cascading foreign keys and enabled row triggers.'

# No network calls. Even a mistakenly started worker cannot see uncommitted fixtures.
$fixtures = @'
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
INSERT INTO "AdminUser"(id,name,email,"passwordHash",role,"updatedAt")
SELECT 'test-owner-'||n,'Acceptance','owner-'||n||'@example.invalid','disabled-fixture','OWNER',now()
FROM generate_series(1,4) n;
INSERT INTO "AdminSession"("tokenHash","adminId","idleExpiresAt","expiresAt") VALUES
  ('test-idle','test-owner-1',now()-interval '1 minute',now()+interval '1 hour'),
  ('test-absolute','test-owner-2',now()-interval '1 hour',now()-interval '1 minute');
INSERT INTO "PushDevice"(id,"adminId",label,endpoint,auth,p256dh)
SELECT 'test-device-'||n,'test-owner-'||least(n,4),'Acceptance',
       'https://example.invalid/push/'||n,'invalid','invalid'
FROM generate_series(1,5) n;
DELETE FROM "AdminSession" WHERE "adminId"='test-owner-2';

INSERT INTO "Order"(id,"orderNumber","checkoutIdempotencyKey","customerName","customerMobile",
  "shippingAddress1",pincode,city,state,"subtotalPaise","shippingFeePaise","totalPaise","updatedAt")
SELECT 'test-order-'||n,'MNS-ACCEPT-'||n,'test-checkout-'||n,'Fixture','0000000000',
       'Fixture','000000','Fixture','Fixture',100,0,100,now()
FROM generate_series(1,2) n;
INSERT INTO "Payment"(id,"orderId",status,"amountPaise","gatewayPaymentId","reconciliationStatus","updatedAt")
VALUES ('test-p1','test-order-1','CAPTURED',100,'test-g1','RESOLVED',now()),
       ('test-p2','test-order-2','FAILED',100,'test-g2','RESOLVED',now());
INSERT INTO "PaymentCapture"(id,"paymentId","gatewayPaymentId","amountPaise","gatewayCreatedAt","reconciliationStatus")
VALUES ('test-c1','test-p1','test-g1',100,now(),'ALLOCATED_TO_ORDER'),
       ('test-c2','test-p2','test-g2',100,now(),'ALLOCATED_TO_ORDER');
INSERT INTO "OrderPaymentAllocation"(id,"orderId","paymentCaptureId",source)
VALUES ('test-a1','test-order-1','test-c1','AUTOMATIC'),
       ('test-a2','test-order-2','test-c2','AUTOMATIC');
-- Force the real deferred inbox hook while the fixture can still be rolled back.
SET CONSTRAINTS paid_notice_insert IMMEDIATE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM "NotificationLog" WHERE "allocationId"='test-a2')
     OR (SELECT count(*) FROM "PushDelivery" WHERE notice='paid_test-a1'
         AND attempts=0 AND due IS NOT NULL AND outcome IS NULL) <> 5
  THEN RAISE EXCEPTION 'Payment or persistence check failed'; END IF;
  PERFORM record_paid_notice('test-a1');
  IF (SELECT count(*) FROM "NotificationLog" WHERE "allocationId"='test-a1') <> 1
  THEN RAISE EXCEPTION 'Duplicate inbox entry'; END IF;
  BEGIN
    INSERT INTO "PushDelivery"(notice,device) VALUES ('paid_test-a1','test-device-1');
    RAISE EXCEPTION 'Duplicate delivery allowed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;

-- Bypass the inbox helper to independently exercise the push trigger's paid guard.
INSERT INTO "NotificationLog"(id,"orderId","allocationId",channel,recipient,template,"updatedAt")
VALUES ('test-unpaid','test-order-2','test-a2','ADMIN','OWNER','PAID_ORDER',now()),
       ('test-unallocated','test-order-1',NULL,'ADMIN','OWNER','PAID_ORDER',now());
DO $$
BEGIN
  IF (SELECT count(*) FROM "PushDelivery") <> 5
  THEN RAISE EXCEPTION 'Unexpected fan-out'; END IF;

  UPDATE "AdminUser" SET "passwordHash"='changed-fixture' WHERE id='test-owner-1';
  UPDATE "AdminUser" SET "isActive"=false WHERE id='test-owner-2';
  UPDATE "AdminUser" SET role='STAFF' WHERE id='test-owner-3';
  UPDATE "AdminUser" SET role='OWNER',"isActive"=true WHERE id IN ('test-owner-2','test-owner-3');
  IF EXISTS (SELECT FROM "PushDevice" WHERE "adminId"<>'test-owner-4')
     OR (SELECT count(*) FROM "PushDelivery") <> 2
  THEN RAISE EXCEPTION 'Owner revocation or isolation failed'; END IF;

  DELETE FROM "PushDevice" WHERE id='test-device-4' AND "adminId"='test-owner-4';
  IF (SELECT count(*) FROM "PushDelivery") <> 1
     OR NOT EXISTS (SELECT FROM "PushDelivery" WHERE device='test-device-5')
  THEN RAISE EXCEPTION 'Device revocation overreached'; END IF;
  DELETE FROM "AdminUser" WHERE id='test-owner-4';
  IF EXISTS (SELECT FROM "PushDevice") OR EXISTS (SELECT FROM "PushDelivery")
  THEN RAISE EXCEPTION 'Account cascade failed'; END IF;
END $$;
ROLLBACK;
'@
$null = Invoke-ScratchSql 'payment, persistence, deduplication and revocation fixtures' $fixtures
$after = Invoke-ScratchSql 'final fingerprints' $snapshot
if ($before -cne $after) { throw 'Restored business data changed. Inspect the isolated database.' }
$null = Invoke-ScratchSql 'post-rollback checks' $catalog
Write-Host "PASS: fixtures rolled back and all original public table fingerprints match. Retained $database."
