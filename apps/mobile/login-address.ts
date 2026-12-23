// The addresses the login check knows. Shared by the app and its page scripts.
export const BOOK_ORIGIN = "https://book.olacabs.com";
export const SIGN_IN_ORIGIN = "https://accounts.olacabs.com";

// Ola books at /web-api/book (and /web-api/book/retry). Any path that says
// "book" is refused, except the cancel call. A path that can't be read is
// refused too. Only the address is looked at, never what would be sent.
export function isBookingAddress(url: string, base?: string) {
  try {
    const path = decodeURIComponent(new URL(url, base).pathname).toLowerCase();
    return path.includes("book") && !/\/book\/abort\/?$/.test(path);
  } catch {
    return true;
  }
}
