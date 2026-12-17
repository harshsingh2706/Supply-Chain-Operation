/** Tests never touch the application database: they use a dedicated `app_db_test` database. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/app_db_test";
