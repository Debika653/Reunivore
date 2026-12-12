import 'dotenv/config';
import pool from './db.js';

const OLD_EMAIL = 'reunivore123@.com';
const NEW_EMAIL = 'reunivore123@gmail.com';
const EXPECTED_DATABASE = 'reunivore_registry_db';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

const host = (process.env.MYSQL_HOST || 'localhost').trim().toLowerCase();
const database = (process.env.MYSQL_DATABASE || EXPECTED_DATABASE).trim();
const args = process.argv.slice(2);
const checkOnly = args.length === 1 && args[0] === '--check';

let connection;
let transactionOpen = false;

try {
  if (args.length && !checkOnly) {
    throw new Error('Usage: npm run admin:update-email [-- --check]');
  }
  if (process.env.NODE_ENV === 'production' || !LOCAL_HOSTS.has(host)) {
    throw new Error('Refusing to run: MYSQL_HOST must identify a local development server.');
  }
  if (database !== EXPECTED_DATABASE) {
    throw new Error(`Refusing to run against unexpected database "${database}".`);
  }

  connection = await pool.getConnection();
  const [databaseRows] = await connection.query('SELECT DATABASE() AS database_name');
  if (databaseRows[0]?.database_name !== EXPECTED_DATABASE) {
    throw new Error('Connected database does not match the expected local development database.');
  }

  if (checkOnly) {
    const [oldAccounts] = await connection.execute(
      'SELECT id, role FROM users WHERE email = ?',
      [OLD_EMAIL]
    );
    const [newAccounts] = await connection.execute(
      'SELECT id FROM users WHERE email = ?',
      [NEW_EMAIL]
    );
    if (oldAccounts.length !== 1 || oldAccounts[0].role !== 'admin') {
      throw new Error('Expected exactly one existing administrator with the old email.');
    }
    if (newAccounts.length !== 0) {
      throw new Error('The new email is already registered; no changes were made.');
    }
    console.log('Preflight passed: one target admin exists, the new email is unused, and the database is local.');
  } else {
    await connection.beginTransaction();
    transactionOpen = true;

    const [oldAccounts] = await connection.execute(
      `SELECT id, name, phone, password_hash, role
       FROM users WHERE email = ? FOR UPDATE`,
      [OLD_EMAIL]
    );
    if (oldAccounts.length !== 1 || oldAccounts[0].role !== 'admin') {
      throw new Error('Expected exactly one existing administrator with the old email.');
    }

    const [newAccounts] = await connection.execute(
      'SELECT id FROM users WHERE email = ? FOR UPDATE',
      [NEW_EMAIL]
    );
    if (newAccounts.length !== 0) {
      throw new Error('The new email is already registered; no changes were made.');
    }

    const account = oldAccounts[0];
    const [updateResult] = await connection.execute(
      `UPDATE users SET email = ?
       WHERE id = ? AND email = ? AND role = 'admin'`,
      [NEW_EMAIL, account.id, OLD_EMAIL]
    );
    if (updateResult.affectedRows !== 1) {
      throw new Error(`Expected to update exactly one admin account; updated ${updateResult.affectedRows}.`);
    }

    const [updatedAccounts] = await connection.execute(
      `SELECT email, name, phone, password_hash, role
       FROM users WHERE id = ?`,
      [account.id]
    );
    const updated = updatedAccounts[0];
    if (updatedAccounts.length !== 1 || updated.email !== NEW_EMAIL ||
        updated.role !== account.role || updated.name !== account.name ||
        updated.phone !== account.phone || updated.password_hash !== account.password_hash) {
      throw new Error('Post-update verification failed; the transaction will be rolled back.');
    }

    const [emailMatches] = await connection.execute(
      'SELECT id FROM users WHERE email = ?',
      [NEW_EMAIL]
    );
    if (emailMatches.length !== 1 || String(emailMatches[0].id) !== String(account.id)) {
      throw new Error('The new email did not resolve to exactly the updated account.');
    }

    await connection.commit();
    transactionOpen = false;
    console.log(`Updated exactly one existing admin email: ${OLD_EMAIL} -> ${NEW_EMAIL}.`);
    console.log('Verified the role and preserved the existing name, phone number, and password hash.');
  }
} catch (error) {
  if (connection && transactionOpen) {
    try {
      await connection.rollback();
      transactionOpen = false;
    } catch (rollbackError) {
      console.error(`Rollback failed: ${rollbackError.message}`);
    }
  }
  console.error(`Admin email update failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (connection) connection.release();
  await pool.end();
}
