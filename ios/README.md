# BandMixer Mk2 iOS — 구현 전

이 폴더는 iPhone·iPad용 소스를 위한 자리입니다. 현재 Swift 소스, Xcode 프로젝트, IPA, Actions 워크플로는 없습니다.

## 확정한 방향

- iOS 18 이상을 지원하는 하나의 앱을 두 기기에 설치합니다.
- iPhone XS·iOS 18: 전경 분리. 분리 중 자동 잠금을 방지하고 백그라운드 진입 시 안전하게 중단합니다.
- iPad Air 3·iPadOS 26.7: `BGContinuedProcessingTask`로 백그라운드 CPU 분리를 지원합니다. 시스템 거절 시 전경으로 전환하며 지속 실행은 보장하지 않습니다.
- 공통: SCNet 4파트 오프라인 분리·FLAC 저장·믹서·배속·A/B 반복·백그라운드 음악 재생.
- YouTubeKit의 로컬 추출을 사용하며 외부 추출 서버는 사용하지 않습니다. 실제 다운로드 성공은 별도 검증합니다.
- Android 웹 화면·모델·기준 데이터를 재사용하고 Swift·WKWebView로 네이티브 기능을 연결합니다.
- Windows에서 개발하고 GitHub Actions macOS 러너에서 빌드·서명한 뒤 TestFlight로 설치합니다.

Apple Developer 가입과 서명 설정이 필요합니다. 두 기기의 분리 속도·메모리·청취, iPad의 실제 백그라운드 처리는 아직 검증하지 않았습니다. Android 구현 기준은 [Android README](../android/README.md)를 참고합니다.
