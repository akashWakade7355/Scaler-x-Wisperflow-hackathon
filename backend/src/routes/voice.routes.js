const express = require("express");
const voiceController = require("../controllers/voice.controller");

const router = express.Router();

router.post("/parse", voiceController.parseVoice);
router.post("/resolve-clarification", voiceController.resolveClarification);

module.exports = router;
