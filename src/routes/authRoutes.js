const express = require("express");
const config = require("../config");

const router = express.Router();

router.get("/login", (req, res) => {
  if (req.session && req.session.isAdmin) {
    return res.redirect("/admin");
  }
  return res.render("login", { error: null });
});

router.post("/login", (req, res) => {
  const { username, password } = req.body;

  if (username === config.admin.username && password === config.admin.password) {
    req.session.isAdmin = true;
    req.session.username = username;
    return res.redirect("/admin");
  }

  return res.status(401).render("login", {
    error: "Sai tài khoản hoặc mật khẩu."
  });
});

router.get("/logout", (req, res) => {
  req.session.destroy(() => {
    res.redirect("/stats");
  });
});

module.exports = router;
