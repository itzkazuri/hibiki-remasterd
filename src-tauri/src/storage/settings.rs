use rusqlite::{params, OptionalExtension};

use crate::error::{AppError, AppResult};

use super::Storage;

impl Storage {
    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.db()?;
        Ok(conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let key = key.trim();
        if key.is_empty() {
            return Err(AppError::InvalidInput("Kunci pengaturan kosong.".into()));
        }
        let conn = self.db()?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }
}
