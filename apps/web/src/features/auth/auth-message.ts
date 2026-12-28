export interface AuthErrorLike {
  status?: number;
  code?: string;
  message?: string;
}

export function getAuthErrorStatus(error: unknown): number | undefined {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") return status;
  }
  return undefined;
}

export function isRateLimited(error: unknown): boolean {
  return getAuthErrorStatus(error) === 429;
}

export function loginErrorMessage(error: unknown): string {
  if (isRateLimited(error)) {
    return "Terlalu banyak percobaan login. Coba lagi nanti.";
  }
  return "Email atau password salah.";
}

export function forgotPasswordErrorMessage(error: unknown): string | null {
  if (isRateLimited(error)) {
    return "Terlalu banyak permintaan. Coba lagi nanti.";
  }
  return null;
}

export function resetPasswordErrorMessage(error: unknown): string {
  if (isRateLimited(error)) {
    return "Terlalu banyak permintaan. Coba lagi nanti.";
  }
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  if (code === "INVALID_TOKEN" || code.includes("TOKEN")) {
    return "Tautan reset tidak valid atau sudah kedaluwarsa. Minta tautan baru.";
  }
  return "Password gagal diubah. Pastikan password memenuhi syarat lalu coba lagi.";
}
