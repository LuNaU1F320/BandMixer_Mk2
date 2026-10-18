# Android 0.3.9.1 — 분리 버퍼 재사용과 안전한 이어받기

## 변경된 동작

- 분리 입출력을 native-order direct FloatBuffer와 ONNX 텐서로 곡당 한 번 생성합니다. OrtSession의 pinned outputs를 사용하고 Result만 청크마다 닫습니다. 고정 텐서는 곡 처리 종료·예외·취소 시 use 블록에서 닫습니다.
- 입력 마지막 패딩만 초기화하고, PCM 읽기 버퍼와 입력/출력 Map을 재사용합니다. 출력 전체 FloatBuffer 복사 대신 고정 출력의 채널을 재사용 배열로 읽습니다.
- StemOverlapAdd는 창 가중치를 곡당 한 번 계산합니다. 기존 프레임 중심의 교차 채널 접근을 채널별 연속 배열 접근으로 바꿨습니다. 누산·정규화·양자화 계산 순서와 25% 중첩, 마지막 청크 및 파트 매핑은 유지합니다.
- 유튜브는 최고 비트레이트 선택을 유지합니다. 수신 중 끊겼을 때 전체 길이와 ETag/Last-Modified가 있는 경우에만 Range/If-Range로 이어받습니다. 응답의 시작·끝·전체 길이·파일 식별값을 검증합니다.
- 서버가 Range 요청에 200 전체 응답을 반환하면 덮어쓰고, 잘못된 206/416 또는 바뀐 식별값이면 부분 파일을 버리고 다시 받습니다. 검증 정보가 없으면 기존처럼 처음부터 다시 받습니다. 최대 3회와 취소/실패 시 정리를 유지합니다. 이번 기능은 한 작업 안의 재시도이며 앱 종료 후 이어받기는 아닙니다.
- 네트워크 출력 버퍼를 64KiB로 맞춰 작은 수신 블록을 모아 기록합니다. 정상 연결에서의 다운로드 최고 속도가 빨라졌다는 실측 결과는 없습니다.
- 완료 패널을 유지하고 다운로드·분리 처리·전체 시간을 초 단위로 표시합니다. 곡 폴더 performance.json에 모델 확인·디코딩·세션 초기화·입력 준비·추론·합성·FLAC 저장·총 시간을 ms로 기록합니다. 기록 실패는 완료된 라이브러리를 실패로 바꾸지 않습니다.

## 실행 방식과 범위

같은 모델 파일·CPU 4스레드·44.1kHz 스테레오·25% 중첩·FLAC을 유지합니다. 모델 그래프의 Conv 94개 중 82개가 1D, 12개가 2D였으며 XNNPACK의 Conv 지원은 2D에 한정되어, 기기에서 가속 이득을 확인하지 않은 EP는 이번에 켜지 않았습니다. NPU/서버 처리나 음질을 낮추는 모델 교체는 포함하지 않습니다. Windows 버전은 수정하지 않았습니다.

공식 API 근거:

- direct FloatBuffer 생성 및 비-direct 입력의 복사 규칙: https://github.com/microsoft/onnxruntime/blob/v1.17.1/java/src/main/java/ai/onnxruntime/OnnxTensor.java
- pinned outputs의 소유권과 Result.close 규칙: https://github.com/microsoft/onnxruntime/blob/v1.17.1/java/src/main/java/ai/onnxruntime/OrtSession.java
- 가속 연산 지원 범위: https://onnxruntime.ai/docs/execution-providers/Xnnpack-ExecutionProvider.html

## 주요 변경 파일

- app/src/main/java/app/bandmixer/mk2/separation/OnDeviceSeparator.kt, YouTubeDownloader.kt, SeparationService.kt
- app/src/main/java/app/bandmixer/mk2/audio/StemOverlapAdd.kt
- app/src/main/assets/web/app.js, tools/test-web.cjs
- app/src/test/java/app/bandmixer/mk2/StemOverlapAddTest.kt, YouTubeRecoveryTest.kt
- app/src/androidTest/java/app/bandmixer/mk2/TensorReuseIntegrationTest.kt 및 212바이트 검사 모델 assets/reference/reusable_io.onnx
- tools/check-reused-inference.py: 호스트 correctness 검사, 속도 벤치마크 아님.
- app/build.gradle.kts: versionCode 11 / versionName 0.3.9.1-android.
- README.md

## 직접 검증한 사항

```powershell
node --check android/app/src/main/assets/web/app.js
node android/tools/test-web.cjs
& .venv/Scripts/python.exe android/tools/check-reused-inference.py
$env:JAVA_HOME='C:/Program Files/Java/jdk-18.0.2.1'
$env:BANDMIXER_YOUTUBE_SMOKE='1'
& .tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
& .tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.9.1.apk
```

- 단위 테스트 23개 통과, 생략 없음. 새 합성 검사는 전체 청크·중첩·짧은 마지막 청크·네 파트에서 기존 PCM과 바이트 단위 일치를 확인했습니다.
- 연결 복구 검사 10개 통과. 새 검사는 검증된 206 이어받기, 200 전체 응답 덮어쓰기, 잘못된 범위/416 재시작, 식별값 변경 시 재시작을 포함합니다.
- 실제 공개 유튜브 영상 jNQXAC9IVRw를 PC JVM에서 252,182바이트 다운로드했습니다. 실제 서버 연결을 인위적으로 끊어서 이어받기를 실행한 검사는 아니며, 이어받기 분기는 모의 HTTP 연결로 검증했습니다.
- Windows 호스트 Python ONNX Runtime 1.30.0에서 같은 실제 모델의 두 입력을 일반 출력/재사용 출력 버퍼로 비교했고 최대 차이는 각각 0이었습니다. Android의 Java ONNX Runtime 1.17.1 실행 또는 성능 증거로 간주하지 않습니다.
- Android direct 텐서의 입력 갱신·pinned 출력·Result.close 후 버퍼 생존 검사를 추가했고 계측 테스트 APK 빌드는 통과했습니다. 기기에서 실행하지 않았습니다. 기존 실제 모델/FLAC 기준 검사도 기기에서는 미실행입니다.
- 웹 회귀 검사 통과. 기존 손잡이 볼륨·구간 반복·작업 상태 검사와 완료 시간 표시를 확인했습니다.
- Lint·앱/계측 테스트 APK 빌드 BUILD SUCCESSFUL. 기존 의존성 버전·Overdraw·아이콘 관련 경고 9건, 오류 없음.
- 최종 APK의 versionCode 11, singleTask 유지, 모델 SHA-256 불변, 웹 소스 일치, v2 서명을 확인했습니다.

배포물: BandMixer_Mk2_Mobile_0.3.9.1.apk, 210,993,298 bytes.

SHA-256: cc3fb2b3abaa648bf3375912b93453fd558a09d29defd20675b21797671bbbf0

검사 기록: build-verification-0.3.9.1.log, apk-signature-0.3.9.1.log, apk-manifest-0.3.9.1.log, apk-verification-0.3.9.1.json, inference-binding-check-0.3.9.1.json, overlap-result-0.3.9.1.xml, youtube-recovery-result-0.3.9.1.xml, youtube-network-result-0.3.9.1.xml.

## 검증하지 못한 사항과 이유

연결 기기가 없어 실제 휴대폰의 분리 성공·청취·메모리·발열·배터리·전후 처리 시간 및 Wi-Fi 끊김 복구는 미측정입니다. 전체 지연이 몇 % 줄었다거나 몇 배 빨라졌다고 주장할 수 없습니다. 모델 추론 자체는 같은 CPU 그래프이므로, 추론이 대부분인 기기에서는 총시간 개선 폭이 작을 수도 있습니다.

## 사용자에게 필요한 조치

기존 앱 삭제 없이 0.3.9.1 APK로 업데이트합니다. 같은 곡을 처리하고 완료 패널의 다운로드/분리 처리/전체 시간을 확인합니다. 최초 모델 준비 여부와 발열 상태에 따라 차이가 있으므로 이를 구분합니다. 파트 소리·길이·재생 및 A/B 반복도 확인하고, 오류가 나면 전체 문구와 기종을 전달합니다.
