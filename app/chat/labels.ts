import type { ChatErrorCode } from "../../server/agent/errors.ts";
import type { ToolPart } from "./types.ts";

type Label = { running: string; done: (data: never) => string; failed: string };

const count = (n: number, noun: string, none: string) => (n === 0 ? none : `${n} ${noun} bulundu`);

const LABELS: Record<ToolPart["type"], Label> = {
  "tool-search_flights": {
    running: "Uçuşlar aranıyor…",
    done: (data: { flights: unknown[] }) => count(data.flights.length, "uçuş", "Uygun uçuş yok"),
    failed: "Uçuş araması yapılamadı",
  },
  "tool-get_flight_status": {
    running: "Uçuş durumu sorgulanıyor…",
    done: () => "Uçuş durumu alındı",
    failed: "Uçuş durumu alınamadı",
  },
  "tool-list_my_bookings": {
    running: "Biletlerinize bakılıyor…",
    done: () => "Biletlerinize bakıldı",
    failed: "Biletlerinize ulaşılamadı",
  },
  "tool-search_knowledge": {
    running: "Kurallara ve bilgilere bakılıyor…",
    done: (data: { passages: unknown[] }) =>
      data.passages.length ? "Kurallara ve bilgilere bakıldı" : "Bu konuda bilgi bulunamadı",
    failed: "Bilgilere ulaşılamadı",
  },
  "tool-show_comparison": {
    running: "Karşılaştırma hazırlanıyor…",
    done: () => "Karşılaştırma hazır",
    failed: "Karşılaştırma hazırlanamadı",
  },
  "tool-book_flight": {
    running: "Bilet alınıyor…",
    done: () => "Bilet alındı",
    failed: "Bilet alınmadı",
  },
  "tool-cancel_booking": {
    running: "İptal ediliyor…",
    done: () => "Bilet iptal edildi",
    failed: "Bilet iptal edilmedi",
  },
  "tool-change_booking_date": {
    running: "Tarih değiştiriliyor…",
    done: () => "Biletin tarihi değişti",
    failed: "Tarih değiştirilmedi",
  },
};

/** The status line of a tool call. */
export function toolLabel(part: ToolPart): {
  text: string;
  state: "running" | "done" | "failed" | "declined";
} {
  const { running, done, failed } = LABELS[part.type];
  if (part.state === "output-available") {
    return part.output.ok
      ? { text: done(part.output.data as never), state: "done" }
      : { text: failed, state: "failed" };
  }
  const isWrite = /book_flight|cancel_booking|change_booking_date/.test(part.type);
  if (part.state === "output-error") {
    // Only an approved change can have been saved before Stop or a restart cut it off.
    const text =
      isWrite && part.approval?.approved
        ? "İşlem yarıda kaldı, Biletlerim sayfasından kontrol edin"
        : failed;
    return { text, state: "failed" };
  }
  // The visitor said no, so this is not a fault.
  if (part.state === "output-denied") return { text: failed, state: "declined" };
  // Nothing is being cancelled or booked before the user has approved it.
  if (isWrite && part.state !== "approval-responded") {
    return { text: "İşlem hazırlanıyor…", state: "running" };
  }
  return { text: running, state: "running" };
}

const ERRORS: Record<ChatErrorCode, { text: string; canRetry: boolean }> = {
  SESSION_LIMIT_REACHED: {
    text: "Bugünkü mesaj hakkınız doldu. Gece yarısından sonra devam edebilirsiniz.",
    canRetry: false,
  },
  SITE_LIMIT_REACHED: {
    text: "Demo bugünkü toplam mesaj sınırına ulaştı. Yarın tekrar deneyin.",
    canRetry: false,
  },
  MODEL_QUOTA_EXHAUSTED: {
    text: "Asistanın bugünkü kullanım hakkı doldu. Yarın tekrar deneyin.",
    canRetry: false,
  },
  UNAUTHENTICATED: {
    text: "Oturumunuzun süresi doldu. Sayfayı yenileyip asistanı yeniden açın.",
    canRetry: false,
  },
  MESSAGE_TOO_LONG: {
    text: "Bu mesaj çok uzun. Daha kısa yazın veya yeni bir sohbet başlatın.",
    canRetry: false,
  },
  MODEL_BUSY: { text: "Asistan şu an yoğun. Bir dakika sonra tekrar deneyin.", canRetry: true },
  MODEL_UNAVAILABLE: { text: "Asistan cevap veremedi. Tekrar deneyin.", canRetry: true },
  TOOL_ERROR: { text: "İşlem sırasında bir hata oldu. Tekrar deneyin.", canRetry: true },
};

export function errorText(code: string) {
  return ERRORS[code as ChatErrorCode] ?? ERRORS.MODEL_UNAVAILABLE;
}
