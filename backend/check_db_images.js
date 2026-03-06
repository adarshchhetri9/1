const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function checkDB() {
  const latestProducts = await prisma.product.findMany({
    take: 10,
    orderBy: { last_updated: 'desc' },
    select: { id: true, name: true, image_url: true, platform: true, search_query: true, last_updated: true }
  });
  
  console.log('Latest 10 products in DB:');
  console.table(latestProducts);

  const nonNullImages = await prisma.product.count({
    where: { image_url: { not: null } }
  });

  console.log(`\nTotal products with non-null images: ${nonNullImages}`);
}

checkDB().finally(() => setTimeout(() => process.exit(0), 1000));
