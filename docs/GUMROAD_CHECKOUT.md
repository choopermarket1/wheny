# 결제·가격 안내 (2026-12-18 확정)

| 언어 | 가격 |
| --- | --- |
| 한국어 | 5,900원 |
| 영어 | $4.90 |
| 일본어 | ¥590 |
| 중국어 | $4.90 |

- 새 결제는 전부 **Dodo Payments**(부가세 포함 가격)로 받습니다. 화면 가격과 Dodo 상품의 통화별 가격은 항상 같아야 합니다.
- Gumroad 결제는 청구액이 달라 사이트에서 삭제했습니다. 예전 구매자가 라이선스 키로 다시 여는 기능(`/api/gumroad-verify`, `?gumroad_key=`)만 남겨 두었습니다.
- 가격을 바꿀 때: Dodo 상품 가격 → `index.html`의 `PRICE_KRW`·`PRICE_USD`·`PRICE_JPY`와 안내 문구 → `policy.html` 가격표 → `api/reading.js` 순서로 함께 고칩니다.
