# 해외 결제(Gumroad $4.90) 연결 가이드

`choopermarket.gumroad.com/l/wheny` 상품($4.90)으로 **해외(EN·JA·ZH) 유료 잠금**을 여는 구조입니다.
국내(KO)는 포트원 신규 MID 심사 전까지 기존 **무료 공개**(`?pay` 붙이면 테스트 결제)를 유지합니다.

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
   - 현재(2026-12 기준) 이 상품은 꺼져 있는 상태로 확인됨(`is_licensed: false`).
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
