const { pool } = require("../db");

async function recalculateUserScores(conn) {
  const db = conn || pool;

  await db.query(`
    UPDATE users u
    LEFT JOIN (
      SELECT l.user_id, ROUND(SUM(w.points), 2) AS total_score
      FROM action_logs l
      JOIN weights w ON w.action = l.action
      GROUP BY l.user_id
    ) s ON s.user_id = u.id
    SET u.score = COALESCE(s.total_score, 0)
  `);

  await db.query(`
    UPDATE users u
    LEFT JOIN (
      SELECT user_id, MAX(log_date) AS last_date
      FROM action_logs
      WHERE action = 'DISHWASH'
      GROUP BY user_id
    ) d ON d.user_id = u.id
    SET u.last_dishwash_at = d.last_date
  `);
}

async function getWeights(conn) {
  const db = conn || pool;
  const [rows] = await db.query("SELECT action, points FROM weights ORDER BY action");
  return rows;
}

module.exports = {
  recalculateUserScores,
  getWeights
};
