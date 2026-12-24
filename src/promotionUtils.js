// 促銷活動計算：實作移到 src/shared/promoCalc.js（跟 ERP POS 同一份程式與測試案例 tests/promoCases.json）。
// 這支檔案保留舊的匯入路徑，內容原樣轉出。
export {
  isPromotionEligible,
  calcPromotionDiscount,
  filterByChannel,
  combinePromotionDiscounts,
  getAppliedPromotions,
} from "./shared/promoCalc.js";
