# BandMixer Mk2 Android 패치 노트

## 미배포 변경 — 2026-10-23

- 패치 노트 문서와 독립 실행 가능한 `:app:verifyPatchNotes` 검사를 추가합니다. `preBuild`에서 현재 versionName/versionCode의 기록이 정확히 하나 있는지 확인합니다.
- 앱 기능·공유 웹 화면·오디오·저장 형식·버전 번호는 변경하지 않습니다. APK를 만들지 않았습니다.
- 직접 검증: `gradle.bat :app:verifyPatchNotes --offline --console=plain` 정상 통과. `-PpatchNotesFile=<작업 폴더 내 fixture>`로 누락·중복·versionName 불일치·versionCode 불일치의 실패를 각각 확인했습니다. 기존 Gradle 캐시를 사용했으며 APK 생성 태스크는 실행하지 않았습니다.
- `node android/tools/test-web.cjs` 기존 공유 웹 회귀 검사도 통과했습니다. Android 앱 기능·리소스 변경은 없으며 실기기 검증은 수행하지 않았습니다.

## 0.3.9.1-android (12) — 기존 SCNet 소스 기준

- 경량 SCNet ONNX 모델로 네 파트를 FLAC으로 저장합니다. 버퍼 재사용·10% 중첩·무음 청크 생략을 적용했습니다.
- 기존 검증 근거는 `VALIDATION_0.3.9.1_SCNET.md`입니다. 호스트·APK 검사와 실제 기기의 속도·발열·청취 검증은 구분합니다.
- 이후 iOS가 공유하는 웹 소스에 반영된 표시 변경의 기존 APK 포함 여부는 여기서 확정하지 않습니다.
