// Quick dev-DB sanity check after re-seed (Session 73)
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();

(async () => {
  const props = await db.property.findMany({ select: { id: true, name: true } });
  console.log('properties:', props.map((p) => `${p.name}(${p.id})`).join(', '));
  const vendors = await db.vendor.findMany({ select: { name: true } });
  console.log('vendors:', vendors.map((v) => v.name).join(', '));
  const items = await db.inventoryItem.findMany({ select: { name: true } });
  console.log('items:', items.length, '->', items.slice(0, 8).map((i) => i.name).join(', '));
  const stores = await db.store.findMany({ select: { name: true } });
  console.log('stores:', stores.map((s) => s.name).join(', '));
  const contracts = await db.vendorContract.findMany({
    select: { title: true, status: true, vendorName: true },
  });
  console.log('contracts:', JSON.stringify(contracts));
  const auth = await db.authUser.findMany({ select: { email: true } });
  console.log('users:', auth.map((u) => u.email).join(', '));
  await db.$disconnect();
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
