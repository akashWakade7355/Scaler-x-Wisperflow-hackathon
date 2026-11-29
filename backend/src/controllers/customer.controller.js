const { z } = require("zod");
const customerService = require("../services/customer.service");

const createCustomerSchema = z.object({
  name: z
    .string({ error: "Customer name is required" })
    .trim()
    .min(1, "Customer name is required"),
  phone: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => {
      if (!val) return null;
      return val;
    })
    .refine(
      (val) => {
        if (val === null) return true;
        const normalized = val.replace(/[\s-]/g, "");
        return /^(?:\+?91|0)?[6-9]\d{9}$/.test(normalized);
      },
      { message: "Invalid Indian phone number format" }
    ),
});

async function createCustomer(req, res, next) {
  try {
    const parsed = createCustomerSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid request body";
      return next(customerService.createHttpError(400, message));
    }

    const customer = await customerService.createCustomer(parsed.data);

    return res.status(201).json({
      success: true,
      message: "Customer created successfully",
      data: customer,
    });
  } catch (error) {
    return next(error);
  }
}

async function getCustomers(req, res, next) {
  try {
    const { search } = req.query;
    const customers = await customerService.getCustomers(search);

    return res.status(200).json({
      success: true,
      data: customers,
    });
  } catch (error) {
    return next(error);
  }
}

async function getCustomerById(req, res, next) {
  try {
    const customer = await customerService.getCustomerById(req.params.id);

    return res.status(200).json({
      success: true,
      data: customer,
    });
  } catch (error) {
    return next(error);
  }
}

async function getCustomerBalance(req, res, next) {
  try {
    const balance = await customerService.getCustomerBalance(req.params.id);

    return res.status(200).json({
      success: true,
      data: balance,
    });
  } catch (error) {
    return next(error);
  }
}

async function getCustomerLedger(req, res, next) {
  try {
    const ledger = await customerService.getCustomerLedger(req.params.id);

    return res.status(200).json({
      success: true,
      data: ledger,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createCustomer,
  getCustomers,
  getCustomerById,
  getCustomerBalance,
  getCustomerLedger,
};
