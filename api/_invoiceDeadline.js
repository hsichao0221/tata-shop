// 作廢期限檢查（台灣時間）。
// 規則（綠界官方文件）：發票所屬期別為「單月＋雙月」兩個月一期（1-2、3-4…）；
// 每個單月的「13號 23:59:59」以後（已申報），無法再作廢前兩個月所開立的發票。
// 例如 9、10 月開立的發票，最晚 11/13 能作廢。
// 截止日（預設13）可在後台「金流與發票設定 → 電子發票」調整，各服務商留的緩衝不同(有的用7號、15號)，
// 想保守一點可以調小。超過期限的發票只能改開「折讓」。
export function checkVoidDeadline(invoiceDate, deadlineDay = 13, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(invoiceDate || ""));
  if (!m) return { ok: true, deadline: null }; // 日期看不懂就不擋，交給綠界判斷
  const day = Math.min(28, Math.max(1, parseInt(deadlineDay, 10) || 13));
  let y = +m[1];
  let mo = +m[2];
  const periodStart = mo % 2 === 1 ? mo : mo - 1; // 該期的單月
  let dm = periodStart + 2; // 截止月 = 下一期的單月
  if (dm > 12) { dm -= 12; y += 1; }
  const deadline = `${y}-${String(dm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const tw = new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10); // 台灣今天
  return { ok: tw <= deadline, deadline };
}
