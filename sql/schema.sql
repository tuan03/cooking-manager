CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  score DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  last_dishwash_at DATETIME NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS weights (
  action ENUM('COOKING', 'RICE', 'DISHWASH') PRIMARY KEY,
  points DECIMAL(10,2) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

INSERT INTO weights (action, points)
VALUES
  ('COOKING', 1.00),
  ('RICE', 0.30),
  ('DISHWASH', 1.00)
ON DUPLICATE KEY UPDATE points = VALUES(points);

CREATE TABLE IF NOT EXISTS action_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  log_date DATE NOT NULL,
  action ENUM('COOKING', 'RICE', 'DISHWASH') NOT NULL,
  user_id INT NOT NULL,
  created_by VARCHAR(80) NOT NULL,
  updated_by VARCHAR(80) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_action_logs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT uq_action_per_day_user UNIQUE (log_date, action, user_id)
);

SET @old_idx_exists := (
  SELECT COUNT(1)
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'action_logs'
    AND index_name = 'uq_action_per_day'
);
SET @drop_old_idx_sql := IF(
  @old_idx_exists > 0,
  'ALTER TABLE action_logs DROP INDEX uq_action_per_day',
  'SELECT 1'
);
PREPARE drop_old_idx_stmt FROM @drop_old_idx_sql;
EXECUTE drop_old_idx_stmt;
DEALLOCATE PREPARE drop_old_idx_stmt;

SET @new_idx_exists := (
  SELECT COUNT(1)
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'action_logs'
    AND index_name = 'uq_action_per_day_user'
);
SET @add_new_idx_sql := IF(
  @new_idx_exists = 0,
  'ALTER TABLE action_logs ADD CONSTRAINT uq_action_per_day_user UNIQUE (log_date, action, user_id)',
  'SELECT 1'
);
PREPARE add_new_idx_stmt FROM @add_new_idx_sql;
EXECUTE add_new_idx_stmt;
DEALLOCATE PREPARE add_new_idx_stmt;

CREATE TABLE IF NOT EXISTS absences (
  id INT AUTO_INCREMENT PRIMARY KEY,
  absent_date DATE NOT NULL,
  user_id INT NOT NULL,
  created_by VARCHAR(80) NOT NULL,
  updated_by VARCHAR(80) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_absences_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT uq_absence_per_user_per_day UNIQUE (absent_date, user_id)
);

CREATE TABLE IF NOT EXISTS dishwash_selections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  log_date DATE NOT NULL UNIQUE,
  selected_user_id INT NOT NULL,
  excluded_user_id INT NULL,
  candidate_user_ids JSON NOT NULL,
  selection_mode ENUM('AUTO', 'MANUAL') NOT NULL DEFAULT 'AUTO',
  created_by VARCHAR(80) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_selections_user FOREIGN KEY (selected_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_selections_excluded_user FOREIGN KEY (excluded_user_id) REFERENCES users(id) ON DELETE SET NULL
);

SET @mode_col_exists := (
  SELECT COUNT(1)
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'dishwash_selections'
    AND column_name = 'selection_mode'
);
SET @add_mode_col_sql := IF(
  @mode_col_exists = 0,
  "ALTER TABLE dishwash_selections ADD COLUMN selection_mode ENUM('AUTO', 'MANUAL') NOT NULL DEFAULT 'AUTO'",
  'SELECT 1'
);
PREPARE add_mode_col_stmt FROM @add_mode_col_sql;
EXECUTE add_mode_col_stmt;
DEALLOCATE PREPARE add_mode_col_stmt;

CREATE TABLE IF NOT EXISTS audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  entity_type VARCHAR(80) NOT NULL,
  entity_id INT NULL,
  operation ENUM('CREATE', 'UPDATE', 'DELETE') NOT NULL,
  changed_by VARCHAR(80) NOT NULL,
  detail_json JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
