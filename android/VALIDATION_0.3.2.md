# Android 0.3.2 — FLAC 길이 불일치 대응

## 변경된 동작

- 새 분리 결과는 이전 버전부터 최종 FLAC으로 저장합니다. WAV로 저장한 뒤 FLAC으로 바꾸는 구조가 아니라, 분리 연산용 임시 PCM을 FLAC으로 인코딩하는 구조입니다.
- 사용자가 보고한 오류는 `FlacEncoder.verify`의 원본 PCM 바이트 수와 FLAC 재디코딩 PCM 바이트 수 비교에서 발생합니다. 어떤 쪽이 얼마나 짧거나 긴지는 구버전 오류 문구만으로 알 수 없습니다.
- 일부 Android FLAC 추출기는 `audio/raw`와 PCM 형식을 반환합니다. 기존 앱은 이 데이터도 MediaCodec에 다시 넣었습니다. 수정본은 추출기가 이미 디코딩한 PCM을 원래 형식 그대로 읽고, 압축 오디오만 MediaCodec으로 보냅니다.
- 압축 오디오 디코더 EOS의 시각을 0으로 되돌리지 않고 마지막 입력 시각으로 전달합니다.
- 길이 불일치 문구에 원본·결과·차이 프레임 수와 파일명을 추가했습니다. 검증을 생략하거나 길이를 잘라 맞추지 않습니다. 검증 실패 시 원본을 보존합니다.

## 원인 확정 범위

확정: 사용자의 보고는 PCM 길이 비교 실패입니다. 코드에 이미 PCM인 데이터를 다시 코덱에 넣는 불필요한 경로가 있었습니다.

미확정: 사용 기기에서 실제로 발생한 길이 차이, FLAC 인코더의 마지막 프레임과 메타데이터, 해당 기기 추출기의 MIME·PCM 형식입니다. 따라서 이번 오류의 근본 원인과 해결 여부를 실기기 증거 없이 확정하지 않습니다.

공식 코드 근거:

- [AOSP FLACExtractor](https://android.googlesource.com/platform/frameworks/av/+/c79ef4d/media/extractors/flac/FLACExtractor.cpp): audio/raw 및 PCM 인코딩 메타데이터 반환.
- [AOSP C2SoftRawDec](https://android.googlesource.com/platform/frameworks/av/+/refs/heads/main/media/codec2/components/raw/C2SoftRawDec.cpp): 입력 버퍼 전달과 PCM 출력 형식 관리.

## 주요 변경 파일

- `app/src/main/java/app/bandmixer/mk2/audio/AudioPcm.kt`
- `app/src/main/java/app/bandmixer/mk2/audio/FlacEncoder.kt`
- `app/src/androidTest/java/app/bandmixer/mk2/AudioIntegrationTest.kt`
- `app/build.gradle.kts`: versionCode 3 / versionName 0.3.2-android
- `README.md`

## 직접 검증한 사항

```powershell
# F:/workspace/BandMixer_Mk2, JDK 18.0.2.1
.tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
.tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.2.apk
```

- Gradle BUILD SUCCESSFUL. 단위 테스트·Lint·앱 APK 및 계측 테스트 APK 빌드 통과.
- APK 서명 검사 통과. 기존 APK와 같은 디버그 서명 인증서입니다.
- APK 안의 모델 SHA-256을 기존 배포 모델과 비교해 일치를 확인했습니다.
- 새 계측 검사: 1 / 4095 / 4096 / 4097 / 100001 프레임을 FLAC으로 인코딩한 뒤 길이와 PCM 일치를 검사합니다. 컴파일만 확인했으며 기기 실행은 미실행입니다.
- 배포 APK: `BandMixer_Mk2_Mobile_0.3.2.apk`, 210,861,772 bytes.
- APK SHA-256: `5b033a00e49bc8c7d1bb2b61d9465eb4a806ea946fbce656d9d99cb0a54dbb69`
- 빌드 로그: `build-verification-0.3.2.log`. 패키지 검사: `apk-verification-0.3.2.json`.

## 검증하지 못한 사항과 이유

실기기 연결 없이 진행했고 사용자는 직접 APK를 확인하는 방식을 선택했습니다. 해당 기기의 길이 불일치 재현·FLAC 왕복·실제 재생은 검증하지 못했습니다. PC의 빌드 통과를 문제 해결 증거로 간주하지 않습니다.

## 사용자에게 필요한 조치

앱을 삭제하지 말고 0.3.2 APK로 업데이트한 뒤 동일한 WAV 변환을 다시 확인합니다. 실패하면 길이 오류 문구 전체(원본/결과/차이 프레임 수 포함)와 기종·Android 버전을 전달합니다. 실패 시 기존 WAV는 보존됩니다.
