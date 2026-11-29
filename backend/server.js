require("dotenv").config();

const express = require("express");
const cors = require("cors");
const prisma = require("./src/config/prisma");
const customerRoutes = require("./src/routes/customer.routes");
const transactionRoutes = require("./src/routes/transaction.routes");
const voiceRoutes = require("./src/routes/voice.routes");
const dashboardRoutes = require("./src/routes/dashboard.routes");

const app = express();
const PORT = process.env.PORT || 5001;

app.use(cors());
app.use(express.json());

app.get("/health", async (req, res, next) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      success: true,
      message: "Bol-Khata backend is running",
      database: "connected",
    });
  } catch (error) {
    next(error);
  }
});

app.use("/api/customers", customerRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/voice", voiceRoutes);
app.use("/api/dashboard", dashboardRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  const statusCode = err.statusCode || err.status || 500;
  res.status(statusCode).json({
    success: false,
    message: err.message || "Internal server error",
    ...(err.data !== undefined ? { data: err.data } : {}),
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running on http://0.0.0.0:${PORT}`);
});
