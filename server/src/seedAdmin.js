import 'dotenv/config';
import bcrypt from 'bcryptjs';
import pool from './db.js';

const [name, email, phone, password] = process.argv.slice(2);
if (![name, email, phone, password].every(Boolean) || password.length < 12) {
  console.error('Usage: npm run seed:admin -- "Admin name" admin@example.org 5551234567 "strong-password-12+"');
  process.exitCode = 1;
} else {
  try {
    const [existing] = await pool.execute('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]);
    if (existing.length) {
      throw new Error('An account with that email already exists.');
    }
    const passwordHash = await bcrypt.hash(password, 12);
    await pool.execute(
      'INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)',
      [name.trim(), email.trim().toLowerCase(), phone.trim(), passwordHash, 'admin']
    );
    console.log(`Administrator account created for ${email.toLowerCase()}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
