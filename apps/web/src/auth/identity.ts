export function identity(contact: string) {
  return contact.includes("@") ? { email: contact } : { phone: contact };
}
