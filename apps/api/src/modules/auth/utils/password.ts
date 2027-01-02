import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;
// Match the cost of a failed login even for an unknown account.
const fallback = bcrypt.hashSync("unknown account", SALT_ROUNDS);

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  passwordHash?: string,
): Promise<boolean> {
  return bcrypt.compare(password, passwordHash ?? fallback);
}
