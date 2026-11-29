const { Prisma } = require("@prisma/client");
const prisma = require("../config/prisma");

const IST_TIMEZONE = "Asia/Kolkata";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Compute UTC [start, end) Date bounds for "today" in Asia/Kolkata.
 */
function getTodayBoundsIST(now = new Date()) {
  const istDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const start = new Date(`${istDate}T00:00:00.000+05:30`);
  const end = new Date(start.getTime() + ONE_DAY_MS);
  return { istDate, start, end };
}

/**
 * Extract UDHAAR and JAMA Prisma.Decimal totals from grouped transaction rows.
 */
function summarizeByType(groupedRows) {
  let udhaar = new Prisma.Decimal(0);
  let jama = new Prisma.Decimal(0);

  for (const row of groupedRows) {
    const sum = row._sum.amount
      ? new Prisma.Decimal(row._sum.amount)
      : new Prisma.Decimal(0);

    if (row.type === "UDHAAR") {
      udhaar = sum;
    } else if (row.type === "JAMA") {
      jama = sum;
    }
  }

  return { udhaar, jama };
}

/**
 * Compute overall outstanding balance, today's UDHAAR/JAMA in Asia/Kolkata, and customer count.
 */
async function getDashboardSummary() {
  const { start, end } = getTodayBoundsIST();

  const [allGrouped, todayGrouped, totalCustomers] = await Promise.all([
    prisma.transaction.groupBy({
      by: ["type"],
      _sum: { amount: true },
    }),
    prisma.transaction.groupBy({
      by: ["type"],
      where: {
        createdAt: {
          gte: start,
          lt: end,
        },
      },
      _sum: { amount: true },
    }),
    prisma.customer.count(),
  ]);

  const allTotals = summarizeByType(allGrouped);
  const todayTotals = summarizeByType(todayGrouped);
  const totalOutstanding = allTotals.udhaar.minus(allTotals.jama);

  return {
    totalOutstanding: totalOutstanding.toFixed(2),
    todayUdhaar: todayTotals.udhaar.toFixed(2),
    todayJama: todayTotals.jama.toFixed(2),
    totalCustomers,
  };
}

/**
 * Fetch the latest 10 transactions with customer ID and name, sorted newest first.
 */
async function getRecentTransactions() {
  const transactions = await prisma.transaction.findMany({
    take: 10,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      customerId: true,
      type: true,
      amount: true,
      description: true,
      createdAt: true,
      customer: {
        select: {
          name: true,
        },
      },
    },
  });

  return transactions.map((tx) => ({
    id: tx.id,
    customerId: tx.customerId,
    customerName: tx.customer.name,
    type: tx.type,
    amount: new Prisma.Decimal(tx.amount).toFixed(2),
    description: tx.description,
    createdAt: tx.createdAt,
  }));
}

/**
 * Aggregate today's UDHAAR transactions in Asia/Kolkata grouped by customer, newest first.
 */
async function getTodayUdhaarCustomers() {
  const { istDate, start, end } = getTodayBoundsIST();

  const grouped = await prisma.transaction.groupBy({
    by: ["customerId"],
    where: {
      type: "UDHAAR",
      createdAt: {
        gte: start,
        lt: end,
      },
    },
    _sum: { amount: true },
    _count: { _all: true },
    _max: { createdAt: true },
  });

  if (grouped.length === 0) {
    return {
      date: istDate,
      totalCustomers: 0,
      totalUdhaar: "0.00",
      customers: [],
    };
  }

  const customerIds = grouped.map((row) => row.customerId);
  const customerRows = await prisma.customer.findMany({
    where: { id: { in: customerIds } },
    select: { id: true, name: true },
  });
  const nameById = new Map(customerRows.map((c) => [c.id, c.name]));

  let overallTotal = new Prisma.Decimal(0);

  const customers = grouped
    .map((row) => {
      const sum = row._sum.amount
        ? new Prisma.Decimal(row._sum.amount)
        : new Prisma.Decimal(0);
      overallTotal = overallTotal.plus(sum);

      return {
        customerId: row.customerId,
        customerName: nameById.get(row.customerId) || `Customer #${row.customerId}`,
        totalUdhaar: sum.toFixed(2),
        transactionCount: row._count._all,
        lastTransactionAt: row._max.createdAt,
      };
    })
    .sort((a, b) => {
      const tA = a.lastTransactionAt ? new Date(a.lastTransactionAt).getTime() : 0;
      const tB = b.lastTransactionAt ? new Date(b.lastTransactionAt).getTime() : 0;
      return tB - tA;
    });

  return {
    date: istDate,
    totalCustomers: customers.length,
    totalUdhaar: overallTotal.toFixed(2),
    customers,
  };
}

module.exports = {
  getDashboardSummary,
  getRecentTransactions,
  getTodayUdhaarCustomers,
};
