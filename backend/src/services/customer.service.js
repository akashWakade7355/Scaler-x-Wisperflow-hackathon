const { Prisma } = require("@prisma/client");
const prisma = require("../config/prisma");

/**
 * Create an Error with an HTTP statusCode and optional payload for centralized error middleware.
 */
function createHttpError(statusCode, message, data) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (data !== undefined) {
    error.data = data;
  }
  return error;
}

/**
 * Parse and validate a positive integer customer ID.
 */
function parseCustomerId(rawId) {
  if (typeof rawId === "number") {
    if (!Number.isSafeInteger(rawId) || rawId <= 0) {
      throw createHttpError(400, "Invalid customer ID");
    }
    return rawId;
  }

  if (typeof rawId !== "string" || !/^\d+$/.test(rawId.trim())) {
    throw createHttpError(400, "Invalid customer ID");
  }

  const id = Number(rawId.trim());
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createHttpError(400, "Invalid customer ID");
  }

  return id;
}

/**
 * Format a transaction amount with the shopkeeper sign convention:
 * UDHAAR (credit given / money out) => negative, JAMA (repayment / money in) => positive.
 */
function formatSignedAmount(type, amount) {
  const absDecimal = new Prisma.Decimal(amount).abs();
  const prefix = type === "UDHAAR" ? "-" : "+";
  return `${prefix}${absDecimal.toFixed(2)}`;
}

/**
 * Compute precise UDHAAR, JAMA, and outstanding balance using Prisma.Decimal.
 * Accepts either the global prisma client or an interactive transaction client (tx).
 */
async function computeCustomerBalance(db, customerId) {
  const groupedTotals = await db.transaction.groupBy({
    by: ["type"],
    where: { customerId },
    _sum: { amount: true },
  });

  let totalUdhaar = new Prisma.Decimal(0);
  let totalJama = new Prisma.Decimal(0);

  for (const row of groupedTotals) {
    const amount = row._sum.amount
      ? new Prisma.Decimal(row._sum.amount)
      : new Prisma.Decimal(0);

    if (row.type === "UDHAAR") {
      totalUdhaar = amount;
    } else if (row.type === "JAMA") {
      totalJama = amount;
    }
  }

  const outstandingBalance = totalUdhaar.minus(totalJama);

  return {
    totalUdhaarDecimal: totalUdhaar,
    totalJamaDecimal: totalJama,
    outstandingBalanceDecimal: outstandingBalance,
    totalUdhaar: totalUdhaar.toFixed(2),
    totalJama: totalJama.toFixed(2),
    outstandingBalance: outstandingBalance.toFixed(2),
  };
}

/**
 * Create a new customer record. Duplicate customer names are allowed.
 */
async function createCustomer({ name, phone }) {
  return prisma.customer.create({
    data: {
      name,
      phone: phone || null,
    },
    select: {
      id: true,
      name: true,
      phone: true,
      createdAt: true,
    },
  });
}

/**
 * List customers sorted newest-first, optionally filtered by case-insensitive name search.
 */
async function getCustomers(search) {
  const trimmedSearch = typeof search === "string" ? search.trim() : "";

  return prisma.customer.findMany({
    where: trimmedSearch
      ? {
          name: {
            contains: trimmedSearch,
            mode: "insensitive",
          },
        }
      : undefined,
    select: {
      id: true,
      name: true,
      phone: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

/**
 * Fetch a single customer by ID or throw 404 if not found.
 */
async function getCustomerById(rawId) {
  const id = parseCustomerId(rawId);

  const customer = await prisma.customer.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      phone: true,
      createdAt: true,
    },
  });

  if (!customer) {
    throw createHttpError(404, "Customer not found");
  }

  return customer;
}

/**
 * Calculate customer outstanding balance (Total UDHAAR - Total JAMA) using Prisma.Decimal.
 */
async function getCustomerBalance(rawId) {
  const customer = await getCustomerById(rawId);
  const summary = await computeCustomerBalance(prisma, customer.id);

  return {
    customerId: customer.id,
    name: customer.name,
    totalUdhaar: summary.totalUdhaar,
    totalJama: summary.totalJama,
    outstandingBalance: summary.outstandingBalance,
  };
}

/**
 * Retrieve a customer's complete ledger (newest first) along with balance totals.
 */
async function getCustomerLedger(rawId) {
  const customer = await getCustomerById(rawId);

  const [transactions, summary] = await Promise.all([
    prisma.transaction.findMany({
      where: { customerId: customer.id },
      select: {
        id: true,
        type: true,
        amount: true,
        description: true,
        originalText: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    computeCustomerBalance(prisma, customer.id),
  ]);

  return {
    customer,
    totalUdhaar: summary.totalUdhaar,
    totalJama: summary.totalJama,
    outstandingBalance: summary.outstandingBalance,
    transactions: transactions.map((tx) => ({
      ...tx,
      amount: new Prisma.Decimal(tx.amount).abs().toFixed(2),
      signedAmount: formatSignedAmount(tx.type, tx.amount),
    })),
  };
}

/**
 * Retrieve a customer's first (initial) UDHAAR transaction along with current balance totals.
 */
async function getInitialUdhaarTransaction(rawId) {
  const customer = await getCustomerById(rawId);

  const [firstUdhaar, summary] = await Promise.all([
    prisma.transaction.findFirst({
      where: { customerId: customer.id, type: "UDHAAR" },
      select: {
        id: true,
        customerId: true,
        type: true,
        amount: true,
        description: true,
        originalText: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    computeCustomerBalance(prisma, customer.id),
  ]);

  return {
    customer,
    initialUdhaar: firstUdhaar
      ? {
          ...firstUdhaar,
          amount: new Prisma.Decimal(firstUdhaar.amount).abs().toFixed(2),
          signedAmount: formatSignedAmount(firstUdhaar.type, firstUdhaar.amount),
        }
      : null,
    totalUdhaar: summary.totalUdhaar,
    totalJama: summary.totalJama,
    outstandingBalance: summary.outstandingBalance,
  };
}

module.exports = {
  createHttpError,
  parseCustomerId,
  formatSignedAmount,
  computeCustomerBalance,
  createCustomer,
  getCustomers,
  getCustomerById,
  getCustomerBalance,
  getCustomerLedger,
  getInitialUdhaarTransaction,
};
