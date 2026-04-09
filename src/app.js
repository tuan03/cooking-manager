const express = require("express");
const session = require("express-session");

const config = require("./config");
const { initDatabase } = require("./db");
const { attachSession } = require("./middleware/auth");

const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const statsRoutes = require("./routes/statsRoutes");

async function bootstrap() {
  await initDatabase();

  const app = express();

  app.set("view engine", "ejs");
  app.set("views", "views");

  app.use(express.urlencoded({ extended: true }));
  app.use(express.static("public"));

  app.use(
    session({
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        maxAge: 1000 * 60 * 60 * 12
      }
    })
  );

  app.use(attachSession);

  app.use((req, res, next) => {
    res.locals.message = req.query.message || null;
    res.locals.messageType = req.query.type || "success";
    res.locals.appTimeZone = config.timeZone;
    next();
  });

  app.use(authRoutes);
  app.use("/admin", adminRoutes);
  app.use(statsRoutes);

  app.use((req, res) => {
    res.status(404).render("error", {
      title: "Không tìm thấy trang",
      message: "Đường dẫn không tồn tại."
    });
  });

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).render("error", {
      title: "Lỗi hệ thống",
      message: err.message || "Đã xảy ra lỗi."
    });
  });

  app.listen(config.port, () => {
    console.log(`Server listening on port ${config.port}`);
  });
}

bootstrap().catch((error) => {
  console.error("Failed to start app", error);
  process.exit(1);
});
