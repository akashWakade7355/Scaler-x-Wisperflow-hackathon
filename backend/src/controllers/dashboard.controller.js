const dashboardService = require("../services/dashboard.service");

async function getSummary(req, res, next) {
  try {
    const summary = await dashboardService.getDashboardSummary();
    return res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (error) {
    return next(error);
  }
}

async function getRecentTransactions(req, res, next) {
  try {
    const transactions = await dashboardService.getRecentTransactions();
    return res.status(200).json({
      success: true,
      data: transactions,
    });
  } catch (error) {
    return next(error);
  }
}

async function getTodayUdhaarCustomers(req, res, next) {
  try {
    const report = await dashboardService.getTodayUdhaarCustomers();
    return res.status(200).json({
      success: true,
      ...report,
    });
  } catch (error) {
    return next(error);
  }
}

async function getOutstandingCustomers(req, res, next) {
  try {
    const report = await dashboardService.getOutstandingCustomers();
    return res.status(200).json({
      success: true,
      ...report,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getSummary,
  getRecentTransactions,
  getTodayUdhaarCustomers,
  getOutstandingCustomers,
};
