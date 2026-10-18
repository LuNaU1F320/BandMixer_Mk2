# Android 0.3.4 — FLAC 완료 검사를 데스크톱 수준으로 축소

## 변경된 동작

- 새 분리 결과와 기존 파트의 선택 변환에서 전체 FLAC 재디코딩·원본 PCM 바이트 비교를 제거했습니다.
- 완료 시에는 파일 존재·비어 있지 않음·FLAC STREAMINFO·기록된 프레임 수·44.1kHz·2채널·16bit만 확인합니다. 헤더만 읽고 오디오 프레임 전체를 스캔하지 않습니다.
- 검증용 임시 `verify.pcm`은 일반 분리·선택 변환에서 생성하지 않습니다. 전체 무손실 비교는 개발·계측 테스트에 남겨 두었습니다.
- 인코더의 마지막 블록 저장과 인코딩 프레임 수 확인은 유지합니다. 무음을 잘라내거나 샘플을 추가하지 않습니다.
- 결과는 vocals/drums/bass/other 네 FLAC입니다. 분리 연산용 임시 PCM은 작업 종료 시 정리합니다.
- 구버전 WAV 파트는 자동 일괄 변환하지 않습니다. 사용자가 선택 변환하면 기본 검사와 라이브러리 저장 성공 후 기존 WAV 파트를 삭제합니다. 선택한 원곡 파일은 유지합니다.
- 이미 같은 곡의 재생 준비가 끝난 경우 선택 변환 후 재생 캐시를 유지해 불필요한 재디코딩을 피합니다. 아직 준비되지 않은 곡과 새 곡은 정상적으로 준비합니다.

## 주요 변경 파일

- `app/src/main/java/app/bandmixer/mk2/audio/FlacEncoder.kt`: 헤더 기반 validateFormat 추가.
- `app/src/main/java/app/bandmixer/mk2/separation/OnDeviceSeparator.kt`, `LibraryFlacConversion.kt`: 전체 검증 대신 기본 검사 호출.
- `app/src/main/java/app/bandmixer/mk2/MainActivity.kt`: 선택 변환 후 기존 재생 캐시 재사용.
- `app/src/main/assets/web/app.js`: 파트 WAV 삭제·원곡 유지 안내.
- `app/src/test/java/app/bandmixer/mk2/FlacRoundTripTest.kt`: 기본 검사와 무음 보존 테스트.
- `app/build.gradle.kts`: versionCode 5 / versionName 0.3.4-android.
- `README.md`.

## 직접 검증한 사항

```powershell
# F:/workspace/BandMixer_Mk2, JDK 18.0.2.1
.tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
node android/tools/test-web.cjs
.tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.4.apk
```

- BUILD SUCCESSFUL. JVM 테스트 8개 통과. 네트워크 테스트 1개는 이번 작업에서 건너뜀.
- 파일 헤더의 길이·샘플레이트·채널·비트 깊이가 다르거나 파일이 비어 있으면 기본 검사가 거부하는 것을 확인했습니다.
- 앞에 4096프레임, 뒤에 4096프레임의 무음이 있는 생성 음원(총 12289프레임)을 FLAC으로 변환한 뒤 전체 PCM 일치 확인. 무음이 제거되지 않았습니다.
- 기존 1/4095/4096/4097/13147776프레임 FLAC 왕복 및 손상 거부 테스트도 통과했습니다. 이는 개발 테스트이며 사용자 변환마다 실행되지 않습니다.
- Web 콜백·브리지 모형 회귀 검사 통과. 실제 Android WebView 표시 검사는 아닙니다.
- 앱과 계측 테스트 APK 빌드 성공. 계측 테스트의 기기 실행은 미실행입니다.
- 일반 분리·변환 코드에서 `FlacEncoder.verify` 및 `verify.pcm` 호출이 제거된 것을 소스에서 확인했습니다.
- APK Signature Scheme v2 서명 검사 통과. 이전 버전과 같은 디버그 서명입니다.
- APK 내부 모델 해시와 변경한 UI 문구 포함을 확인했습니다.

배포물: `BandMixer_Mk2_Mobile_0.3.4.apk`, 210,990,743 bytes.

SHA-256: `fa0b0aab1f8dbf10c2218ef069887caf146bf3fea290d9082ac1d8c013f98e1d`

검사 기록: `build-verification-0.3.4.log`, `apk-signature-0.3.4.log`, `apk-verification-0.3.4.json`.

## 검증하지 못한 사항과 이유

실기기가 연결되지 않아 실제 기기에서 변환 시간·배터리·발열·재생 캐시 재사용·파트 WAV 삭제·새 분리의 전체 흐름은 검증하지 못했습니다. 처리량 감소는 코드 경로로 확인했지만 속도 향상 수치는 측정하지 않았습니다.

헤더 기반 검사는 전체 오디오 데이터의 손상을 보증하지 않습니다. 실제 재생 준비 과정에서 필요한 디코딩과 오류 처리는 유지합니다. 원본과 다른 길이를 무조건 허용하거나 무음으로 간주하지 않습니다.

## 사용자에게 필요한 조치

기존 앱을 삭제하지 말고 0.3.4 APK로 업데이트합니다. 원곡 분리 또는 기존 WAV 곡의 선택 변환 후 목록·재생과 저장 용량을 확인합니다. 원곡은 유지하며, 성공한 선택 변환의 구버전 파트 WAV만 삭제합니다.
