export function identity(contact: string, code?: string) {
  return contact.includes("@")
    ? { email: contact, emailCode: code }
    : { phone: contact, firebaseIdToken: code };
}
