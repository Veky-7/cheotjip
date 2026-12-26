# 첫집점검

아파트 사전점검을 돕는 웹앱입니다. 3D 집에서 하자 자리를 누르고 사진을 찍으면, AI가 하자 종류를 알려 주고 법 기준·확인 방법·조치사항·접수 문구를 정리해 줍니다.

- 주소: https://veky-7.github.io/cheotjip/
- 기록과 사진은 폰 안(IndexedDB)에만 저장됩니다. AI 확인을 누를 때만 줄인 사진 1장을 보냅니다(저장하지 않음).
- 기준: 국토교통부 「공동주택 하자의 조사, 보수비용 산정 및 하자판정기준」(고시 제2026-360호). 참고 숫자는 영국 NHBC 기준.
- AI 결과는 참고용 의견이며 법적 판정이 아닙니다.
- 평면은 영통자이센트럴파크 84㎡ 분양 안내 평면도(C·B 타입)를 원근 보정해 잰 추정값입니다(천장고 2.4m). 문·창·가구의 높이와 모양은 일반적인 규격으로 그린 것이라 실제와 다를 수 있습니다.
- 3D 다시 만들기: `python tools/bake/export.py CB 작업폴더` → 블렌더 `tools/bake/bake.py` → `tools/bake/denoise.py` → `python tools/bake/pack.py 작업폴더 C`. `plans.js`·`interior.js` 를 고치면 다시 구워야 화면에 반영됩니다.

재질·조명: Poly Haven (CC0) — assets/tex/_LICENSE.txt
