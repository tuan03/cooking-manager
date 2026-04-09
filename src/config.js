const path = require("path");
const dotenv = require("dotenv");

dotenv.config();

const config = {
  port: Number(process.env.PORT || 3000),
  timeZone: process.env.APP_TIME_ZONE || "Asia/Ho_Chi_Minh",
  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "root",
    database: process.env.DB_NAME || "dishwash_app"
  },
  sessionSecret: process.env.SESSION_SECRET || "change-me",
  admin: {
    username: process.env.ADMIN_USERNAME || "admin",
    password: process.env.ADMIN_PASSWORD || "admin123"
  },
  schemaFile: path.join(__dirname, "..", "sql", "schema.sql")
};

module.exports = config;
