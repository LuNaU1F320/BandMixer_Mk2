# Android 0.3.7 — 유튜브 연결 끊김·타임아웃 복구

## 진단

- 사용자 보고: Wi-Fi에서 Connection reset, 재시도 시 다운로드 중 timeout.
- 원본 코드는 음원 수신 중 IOException이 한 번 발생하면 부분 파일을 삭제하고 작업을 즉시 실패 처리했습니다. 정보 요청도 앱 수준 재시도가 없었습니다.
- 기본 연결 대기는 15초, 읽기 대기는 20초였습니다. 읽기 대기는 전체 다운로드 제한이 아니라 데이터가 들어오지 않는 구간의 제한입니다.
- 휴대폰의 전체 예외와 실패 링크가 없어 서버·공유기·통신 경로 중 연결을 끊은 주체는 확정할 수 없습니다.
- 수정 전 PC JVM에서 공개 테스트 영상 jNQXAC9IVRw의 정보 추출과 252,182바이트 다운로드가 성공했습니다. 따라서 모든 유튜브 요청이 실패하는 문제는 재현되지 않았습니다. 휴대폰 Wi-Fi의 성공 증거는 아닙니다.
- 공식 NewPipeExtractor 릴리스 목록 확인 결과 사용 중인 v0.26.5가 최신으로 표시되어 의존성 버전은 유지했습니다: https://github.com/TeamNewPipe/NewPipeExtractor/releases
- 공식 네트워크 동작 자료: https://developer.android.com/reference/java/net/URLConnection#setReadTimeout(int), https://developer.android.com/reference/java/net/HttpURLConnection

## 변경된 동작

- 정보 요청과 음원 전송에서 SocketException·SocketTimeoutException·EOFException 및 connection reset을 포함한 TLS 오류를 최대 3회 시도합니다. 0.5초·1초 대기 후 재시도합니다.
- 음원 전송의 읽기 대기만 20초에서 45초로 늘렸습니다. 연결 대기는 15초로 유지합니다.
- 음원 전송은 서버 5xx도 재시도합니다. HTTP 403·429는 반복하지 않고 접근 거부·요청 제한으로 안내합니다. 인증서 검증은 유지합니다.
- 재시도 시 부분 파일은 삭제하고 처음부터 다시 받습니다. 이어 붙이기·손상 파일 성공 등록은 하지 않습니다.
- 최종 네트워크 오류에 정보 요청/음원 다운로드 단계, 호스트, 예외 종류·메시지를 포함합니다. 진단용 주소 표시는 서명된 쿼리 대신 호스트만 사용합니다.
- 취소 예외는 오류로 바꾸거나 재시도하지 않습니다. 동기 정보 추출은 runInterruptible로 실행합니다. 블로킹 네트워크 호출 도중 실제 취소 반응 시간은 기기 검증이 필요합니다.

## 주요 변경 파일

- app/src/main/java/app/bandmixer/mk2/separation/YouTubeDownloader.kt
- app/src/test/java/app/bandmixer/mk2/YouTubeRecoveryTest.kt
- app/build.gradle.kts: versionCode 8 / versionName 0.3.7-android.
- README.md

## 직접 검증한 사항

```powershell
$env:JAVA_HOME='C:/Program Files/Java/jdk-18.0.2.1'
$env:BANDMIXER_YOUTUBE_SMOKE='1'
& .tools/gradle-8.4/bin/gradle.bat -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest --console=plain
node android/tools/test-web.cjs
& .tools/android-sdk/build-tools/34.0.0/apksigner.bat verify --verbose --print-certs android/BandMixer_Mk2_Mobile_0.3.7.apk
```

- Gradle BUILD SUCCESSFUL. 유튜브 네트워크 테스트는 생략되지 않았고 수정 후에도 공개 영상 252,182바이트 다운로드가 성공했습니다.
- 유튜브 복구 테스트 6개 통과: 부분 수신 후 reset 복구, 지속 reset 3회 제한·파일 제거, HTTP 403 단일 시도, timeout 복구·45초 설정, 조기 EOF 복구·취소 보존, TLS reset과 인증서 오류 구분.
- 기존 오디오 계약·FLAC 왕복 및 웹 회귀 검사 통과.
- 계측 테스트 APK는 빌드만 했습니다. 실제 기기 실행은 하지 않았습니다.
- 배포 APK v2 서명, 모델 포함, 웹 JS 소스와 패키지 일치를 확인했습니다.
- APK: BandMixer_Mk2_Mobile_0.3.7.apk, 211,016,094 bytes.
- SHA-256: a6bd82d3fa884ee5604b4bd8c68157ad542be621829547eb576e9dad7f57bfec
- 결과: build-verification-0.3.7.log, youtube-network-result-0.3.7.xml, youtube-recovery-result.xml, apk-signature-0.3.7.log, apk-verification-0.3.7.json.

## 검증하지 못한 사항과 이유

연결 기기와 실패 링크가 없어 사용자 휴대폰 Wi-Fi에서의 실패 재현·수정 후 성공·다운로드부터 분리/재생까지의 실기기 검증은 미실행입니다. 제한 영상·모든 영상 형식의 다운로드 성공도 보장하지 않습니다. 재시도와 대기 증가만으로 지속적인 서버/네트워크 차단을 해소할 수는 없습니다.

## 사용자에게 필요한 조치

앱을 삭제하지 말고 0.3.7 APK로 업데이트하고 같은 링크를 다시 실행합니다. 계속 실패하면 전체 오류 문구와 링크를 기록하고 모바일 데이터에서도 비교합니다. 한쪽 연결에서만 실패하면 해당 네트워크 경로를 우선 조사할 수 있습니다.
