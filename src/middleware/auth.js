function attachSession(req, res, next) {
  res.locals.isAdmin = Boolean(req.session && req.session.isAdmin);
  res.locals.adminUsername = req.session && req.session.username ? req.session.username : null;
  next();
}

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) {
    return next();
  }
  return res.redirect("/login");
}

module.exports = {
  attachSession,
  requireAdmin
};
