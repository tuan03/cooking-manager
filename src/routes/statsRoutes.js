const express = require("express");
const { pool } = require("../db");

const router = express.Router();

router.get(["/", "/stats"], async (req, res, next) => {
  try {
    const [dailyRows] = await pool.query(`
      SELECT
        DATE_FORMAT(l.log_date, '%Y-%m-%d') AS log_date,
        GROUP_CONCAT(DISTINCT CASE WHEN l.action = 'COOKING' THEN u.name END ORDER BY u.name SEPARATOR ', ') AS cooking_name,
        MAX(CASE WHEN l.action = 'RICE' THEN u.name END) AS rice_name,
        MAX(CASE WHEN l.action = 'DISHWASH' THEN u.name END) AS dishwash_name
      FROM action_logs l
      JOIN users u ON u.id = l.user_id
      GROUP BY l.log_date
      ORDER BY l.log_date DESC
      LIMIT 180
    `);

    const [absenceRows] = await pool.query(`
      SELECT DATE_FORMAT(a.absent_date, '%Y-%m-%d') AS absent_date, GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR ', ') AS absent_names
      FROM absences a
      JOIN users u ON u.id = a.user_id
      GROUP BY a.absent_date
    `);

    const [scoreRows] = await pool.query(`
      SELECT id, name, score, last_dishwash_at, is_active
      FROM users
      ORDER BY score DESC, name ASC
    `);

    const [actionCountRows] = await pool.query(`
      SELECT
        u.name,
        SUM(CASE WHEN l.action = 'COOKING' THEN 1 ELSE 0 END) AS cooking_count,
        SUM(CASE WHEN l.action = 'RICE' THEN 1 ELSE 0 END) AS rice_count,
        SUM(CASE WHEN l.action = 'DISHWASH' THEN 1 ELSE 0 END) AS dishwash_count
      FROM users u
      LEFT JOIN action_logs l ON l.user_id = u.id
      GROUP BY u.id, u.name
      ORDER BY u.name
    `);

    const absenceByDate = new Map(absenceRows.map((row) => [row.absent_date, row.absent_names]));

    return res.render("stats", {
      dailyRows: dailyRows.map((row) => ({
        ...row,
        absent_names: absenceByDate.get(row.log_date) || ""
      })),
      scoreRows,
      actionCountRows
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
