# Android 0.3.6 — 파트 볼륨 즉시 적용과 텍스트 선택 억제

## 변경된 동작

- 기존에는 카드 볼륨 입력이 50ms 저장 디바운스를 거친 뒤 재생 엔진에 적용되어 연속 드래그 중 적용이 지연됐습니다.
- 드래그·프리셋·뮤트는 별도 previewStemGain 브리지로 즉시 메모리에 반영하고 다음 믹싱 블록부터 사용합니다. 실제 출력에는 AudioTrack에 이미 대기 중인 버퍼만큼 지연이 있을 수 있습니다.
- 설정 저장은 기존 디바운스를 유지합니다. 다른 곡의 뒤늦은 미리보기는 loadedId 검사로 무시하고, 잘못된 인덱스·비정상 음량은 적용하지 않습니다.
- 볼륨 설정 저장 시 재생 속도가 같으면 PlaybackParams를 다시 적용하지 않습니다.
- 일반 화면은 CSS 선택 금지와 selectstart/contextmenu 억제를 적용합니다. 제목·URL 등 편집 입력창은 선택·붙여넣기를 허용합니다. 터치 스크롤과 슬라이더 이벤트는 차단하지 않습니다.

## 주요 변경 파일

- app/src/main/assets/web/app.js, app.css
- app/src/main/java/app/bandmixer/mk2/MainActivity.kt
- app/src/main/java/app/bandmixer/mk2/audio/MultiTrackPlayer.kt
- tools/test-web.cjs, app/build.gradle.kts, README.md

## 직접 검증한 사항

```powershell
node --check android/app/src/main/assets/web/app.js
node android/tools/test-web.cjs
$env:JAVA_HOME='C:/Program Files/Java/jdk-18.0.2.1'
& .tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
& .tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.6.apk
```

- 구문 검사와 DOM 모형 회귀 검사 통과. 연속 음량 입력·뮤트·프리셋의 즉시 브리지 호출, 저장 병합, 일반 화면 선택 차단과 편집창 예외를 검사했습니다.
- Gradle BUILD SUCCESSFUL. Android 계측 테스트 APK는 빌드만 했으며 기기에서 실행하지 않았습니다.
- 배포 APK의 JS/CSS와 소스 일치, 모델 포함 및 APK v2 서명을 확인했습니다.
- versionCode 7 / versionName 0.3.6-android.
- APK: BandMixer_Mk2_Mobile_0.3.6.apk, 210,974,646 bytes.
- SHA-256: 0ae867e5b4903d668d1108a1b697320eadf42160391958076f58ed2dbca55178
- 로그: build-verification-0.3.6.log, apk-signature-0.3.6.log, apk-verification-0.3.6.json.

## 검증하지 못한 사항과 이유

연결 기기가 없어 실제 청취·볼륨 반응 지연 측정·WebView 길게 누르기와 입력창 붙여넣기는 미실행입니다. DOM 모형 검사는 실제 터치 검증을 대신하지 않습니다.

## 사용자에게 필요한 조치

기존 앱을 삭제하지 말고 새 APK로 업데이트합니다. 재생 중 각 파트 슬라이더를 계속 움직여 음량 변화, 프리셋·뮤트 반응, 곡 전환 후 설정 보존을 확인합니다. 카드·곡 제목을 길게 눌러 선택되지 않는지, 제목 수정과 URL 입력창에서는 선택·붙여넣기가 되는지 확인합니다.
