# 해외 결제(Gumroad $4.90) 연결 가이드

`choopermarket.gumroad.com/l/wheny` 상품($4.90)으로 **포트원 키가 없는 동안의 모든 결제**(해외 EN·JA·ZH + 한국어)를 여는 구조입니다.
포트원 키(`PORTONE_API_SECRET`·`PORTONE_STORE_ID`·`PORTONE_CHANNEL_KEY`)가 주입되면 한국어 화면은 자동으로 **원화 5,900원(PortOne)** 결제로 바뀝니다(코드 수정 불필요).

## 가격·결제 문구 원칙 (2026-12-11 정리)

- 화면 가격은 **실제로 결제되는 금액**과 같아야 합니다: 포트원 준비됨 → `5,900원`, 그 외(해외 경로 Gumroad) → `$4.90` + 원화 병기 **약 6,500원**.
  ⚠ Gumroad는 $4.90를 자체 환율로 원화 환산해 카드에 **₩6,525**(2026-12 실측)로 청구합니다. 그래서 해외 경로에 `5,900원`을 병기하면 표시가와 청구액이 달라져(환불정책 2조 위반 소지) 안 됩니다. `PRICE_APPROX_KRW`(index.html) = 6500이 그 병기값입니다.
- 결제 경로는 언어가 아니라 **결제 수단** 기준입니다(`payProviderId()`): 포트원 준비됨이면 한국어=PortOne, 나머지는 Gumroad/Lemon.
- 라이선스 키 입력칸(`licenseBoxHTML`)과 결제 안내(`payNote`)도 같은 기준이라, **한국어 + Gumroad 결제에서도 키 입력칸이 나옵니다**(예전엔 한국어에서 숨겨져 결제 후 잠금을 못 푸는 구멍이 있었음).
- `/api/reading` 응답이 늦게 와도 `syncPayUI()`가 가격 카드·잠금 카드를 다시 그립니다.

## 흐름

```
해외 사용자 → 무료 영역(한국 이름 카드 · 9:16 스토리 카드 2종 · 무료 맛보기 3항목 · 이번 달 월운)
            → 잠금 카드 "Unlock now · $4.90"
            → Gumroad 오버레이 결제(페이지 안에서 열림)
            → 영수증의 라이선스 키를 잠금 카드 안 입력창에 붙여넣기(또는 ?gumroad_key=...)
            → POST /api/gumroad-verify 가 Gumroad에 검증 → 잠금 해제 · localStorage에 영속
            → 이후 /api/reading 요청마다 서버가 같은 키를 재검증(클라이언트 우회 불가)
```

## 1. Gumroad 상품 설정 (필수)

1. Gumroad → Products → **Wheny K-Saju Full Reading** 편집
2. **Settings → "Generate a unique license key per sale"** 체크 후 저장
   - 이 옵션이 꺼져 있으면 구매자에게 라이선스 키가 발급되지 않아 **결제해도 잠금이 풀리지 않습니다.**
   - 2026-12-11 공개 상품 페이지 확인 결과 `is_licensed: true` — 켜져 있는 상태(2026-12 초 문서의 `false`는 이미 해결됨).
3. 가격이 **$4.90**인지 확인(프론트 표시가·PDF 안내와 같아야 함)

## 2. 환경변수 (Vercel → Settings → Environment Variables)

| 변수 | 필수 | 설명 |
| --- | --- | --- |
| `GUMROAD_PRODUCT_ID` | 선택 | 기본값 `cv20_dCvKpv37pBeh0GDWQ==` (Gumroad 상품 id — URL 슬러그 `cbbokz`와 다름) |
| `GUMROAD_CHECKOUT_URL` | 선택 | 기본값 `https://choopermarket.gumroad.com/l/wheny` |
| `LEMON_CHECKOUT_URL` | 선택 | Lemon Squeezy 승인 후 넣으면 해외 결제가 **자동으로 Lemon으로 전환** (코드 수정 불필요) — ⚠ 단, 아래 5번 주의 참고 |
| `GUMROAD_FREE` | 선택 | `1`이면 해외도 라이선스 없이 무료(긴급 개방용) |

> `/api/reading` 헬스체크(GET)가 위 설정을 프론트에 내려주므로, env만 바꾸면 배포 없이도 다음 방문부터 적용됩니다.

## 3. 상품의 "구매 후" 안내(선택)

Gumroad 상품 편집 → Content(영수증)에 아래 한 줄을 넣으면 복귀가 쉽습니다.

```
Open https://wheny.vercel.app/?gumroad_key=YOUR_LICENSE_KEY (replace with your key) — or paste the key on the reading screen.
```

`?gumroad_key=` 로 들어오면 자동 검증 후 잠금이 풀리고, 주소창의 키는 즉시 지워집니다.

## 4. 검증 방법

```bash
# 엔드포인트 살아있는지
curl https://<도메인>/api/gumroad-verify

# 키 검증(유효 키면 valid:true)
curl -s -X POST https://<도메인>/api/gumroad-verify \
  -H 'Content-Type: application/json' \
  -d '{"license_key":"XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"}'
```

- `valid:false, reason:"invalid"` → 키 오타이거나 **상품의 license key 기능이 꺼져 있음**
- `reason:"refunded"` / `"chargebacked"` / `"cancelled"` → 환불·취소된 결제

## 5. 주의

- 라이선스 키는 **Gumroad 계정 이메일과 함께** 영수증에 표시됩니다. 키를 잃어버린 구매자는
  `choopermarket1@gmail.com` 으로 문의하면 판매자가 Gumroad 판매 내역에서 확인해 줄 수 있습니다.
- Lemon Squeezy로 전환할 때는 **서버측 검증(라이선스 API 또는 웹훅)을 먼저 붙여야 합니다.**
  현재 `/api/reading` 은 `gumroad:<라이선스 키>` 형식만 실제 검증하므로, `LEMON_CHECKOUT_URL` 만 켜고
  서버 검증을 붙이지 않으면 해외 사용자가 결제해도 유료 리포트가 402로 막힙니다.
