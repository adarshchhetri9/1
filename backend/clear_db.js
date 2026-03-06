const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function clearDB() {
  console.log('Clearing old cache data from database...');
  try {
    const result = await prisma.product.deleteMany({});
    console.log(`Database cleared successfully! Deleted ${result.count} records.`);
  } catch (err) {
    console.error('Failed to clear database:', err);
  }
}

clearDB().then(() => prisma.$disconnect());
