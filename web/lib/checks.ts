/**
 * Format checks for the confirm screen, run again on every keystroke. The API applies the same
 * rules and returns `failed_checks`. They ignore the reader's confidence, which is often high when wrong.
 */
const digits = (s: any) => String(s ?? "").replace(/\D/g, "");

export function formatOk(field: string, value: any): boolean {
  if (field === "cnic") return digits(value).length === 13;
  if (field === "phone") {
    let d = digits(value); // the API stores +92 300 1234567 as 03001234567
    if (d.startsWith("0092")) d = d.slice(2);
    if (d.startsWith("92") && d.length === 12) d = "0" + d.slice(2);
    if (d.length === 10 && d.startsWith("3")) d = "0" + d;
    return /^03\d{9}$/.test(d);
  }
  if (field === "family_size") return /^\d+$/.test(String(value ?? "").trim()) && Number(value) >= 1 && Number(value) <= 30;
  return true;
}

export const FORMAT_HINT: Record<string, string> = { cnic: "13 digits", phone: "11 digits, starts with 03", family_size: "1 to 30" };
