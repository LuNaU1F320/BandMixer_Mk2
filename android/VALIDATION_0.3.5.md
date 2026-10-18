# Android 0.3.5 — 글꼴 기호를 SVG 아이콘으로 교체

## 변경된 동작

- 재생·일시정지·처음으로·반복·메뉴·닫기·곡명 수정·추가·기본 음표 표시를 고정된 SVG 경로로 교체했습니다.
- 재생 상태가 바뀌어도 이모지로 돌아가지 않습니다. 재생/일시정지의 aria-label과 title을 상태에 맞춰 갱신합니다.
- 같은 재생 상태가 반복 통지될 때 SVG 내부를 다시 생성하지 않습니다.
- 기존 테마 색은 currentColor로 적용하고 버튼별 크기를 CSS로 지정했습니다. 장식 SVG는 접근성 트리에서 숨기며 삭제 버튼에는 별도 접근성 이름을 지정했습니다.
- 오디오 분리·FLAC·재생 엔진은 변경하지 않았습니다.

## 주요 변경 파일

- `app/src/main/assets/web/index.html`: 초기 버튼 아이콘.
- `app/src/main/assets/web/app.js`: 재생 상태 전환·목록 삭제·커버 기본 아이콘.
- `app/src/main/assets/web/app.css`: 아이콘 크기와 정렬.
- `tools/test-web.cjs`: 재생/일시정지 SVG 및 접근성 이름 전환 확인.
- `app/build.gradle.kts`: versionCode 6 / versionName 0.3.5-android.
- `README.md`.

## 직접 검증한 사항

```powershell
# F:/workspace/BandMixer_Mk2
node --check android/app/src/main/assets/web/app.js
node android/tools/test-web.cjs
.tools/gradle-8.4/bin/gradle.bat -p android assembleDebug --console=plain
.tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.5.apk
```

- JavaScript 구문 검사 통과.
- 기존 Web 콜백·브리지 회귀 검사와 SVG 재생/일시정지 왕복 전환·aria-label 검사 통과. DOM 모형 검사입니다.
- APK 빌드 BUILD SUCCESSFUL. 백엔드 변경이 없어 오디오 전체 테스트는 재실행하지 않았습니다.
- 활성 웹 소스와 APK 내부 index.html/app.js에서 대상 글꼴 기호가 제거되고 SVG가 포함된 것을 검사했습니다.
- APK Signature Scheme v2 서명 검사 통과.

배포물: `BandMixer_Mk2_Mobile_0.3.5.apk`, 210,974,230 bytes.

SHA-256: `8e82dcce143d53694252ad8abc18b9766b91dd45d4cd4d514abc4bf6781dda44`

## 검증하지 못한 사항과 이유

연결 기기가 없어 휴대폰 WebView의 실제 표시·터치와 기종별 시각 검증은 미실행입니다. 소스·DOM 모형·패키지 검사를 실기기 시각 검증으로 간주하지 않습니다.

## 사용자에게 필요한 조치

기존 앱을 삭제하지 말고 0.3.5 APK로 업데이트합니다. 재생/일시정지 버튼을 전환하고 메뉴·반복·처음으로·기본 커버 아이콘의 크기와 정렬을 확인합니다.
