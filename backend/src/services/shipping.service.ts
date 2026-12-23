import { prisma } from "../config/prisma.js";

export async function checkPincodeServiceability(pincode: string) {
  const shipping = await prisma.shippingPincode.findUnique({
    where: { pincode },
    select: {
      pincode: true,
      city: true,
      state: true,
      shippingFeePaise: true,
      isServiceable: true,
    },
  });

  if (!shipping || !shipping.isServiceable) {
    return {
      serviceable: false,
      pincode,
    };
  }

  return {
    serviceable: true,
    pincode: shipping.pincode,
    city: shipping.city,
    state: shipping.state,
    shippingFeePaise: shipping.shippingFeePaise,
  };
}
