import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Role } from '../src/generated/prisma/client';

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_URL,
    ssl: { rejectUnauthorized: false },
    max: 2,
    connectionTimeoutMillis: 15000,
  }),
});

const users = [
  { email: 'admin@nairameter.dev', name: 'Admin', role: Role.ADMIN, balanceKobo: 0 },
  { email: 'ada@nairameter.dev', name: 'Ada', role: Role.USER, balanceKobo: 50_000 },
  { email: 'bola@nairameter.dev', name: 'Bola', role: Role.USER, balanceKobo: 20_000 },
  { email: 'chidi@nairameter.dev', name: 'Chidi', role: Role.USER, balanceKobo: 0 },
];

async function main() {
  for (const u of users) {
    const user = await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: u,
    });
    await prisma.billingConfig.upsert({
      where: { userId: user.id },
      update: {},
      create: { userId: user.id },
    });
    console.log(`${user.role.padEnd(5)} ${user.email}  id=${user.id}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
