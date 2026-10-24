# BandMixer Mk2 무료 계정 iLoader 설치 안내

이 문서는 전달받은 BandMixer IPA를 각자 본인의 Apple 계정으로 서명해 iPhone 또는 iPad에 설치하는 방법을 설명합니다. 유료 Apple Developer Program 가입 없이 개인 기기에서 시험할 때 쓰는 방법입니다.

## 설치 방식과 한계

- IPA를 받은 사람마다 자신의 컴퓨터와 iPhone/iPad를 준비해 설치합니다. IPA를 배포하는 사람에게 UDID를 보낼 필요가 없습니다.
- iLoader는 IPA 가져오기, 무료 Apple 계정으로 서명, USB 설치를 지원하는 무료 오픈 소스 데스크톱 도구입니다. Windows에서는 iTunes 설치가 필요합니다. 최신 공식 설치 파일은 [iLoader 공식 사이트](https://iloader.app/) 또는 [공식 GitHub 저장소](https://github.com/nab138/iloader)에서만 받으세요.
- 웹 페이지에서 IPA를 내려받는 것만으로는 설치되지 않습니다. Windows에서는 브라우저가 아니라 iLoader 데스크톱 앱으로 iPhone/iPad에 설치해야 합니다. iLoader-next 웹 베타는 현재 Windows를 지원하지 않으며 공식 사이트도 보안상 데스크톱 버전을 권장합니다.
- Apple의 무료 Personal Team은 개인 기기 시험용입니다. App ID는 최대 10개, 기기는 최대 3개까지 등록할 수 있고 둘 다 7일 뒤 만료됩니다. 기기에 설치할 수 있는 앱은 최대 3개이며, 앱 설치 프로파일은 발급 후 7일 뒤 만료되어 다시 서명·설치해야 합니다. 유료 계정이 필요한 앱 기능이나 서비스는 무료 서명에서 제한될 수 있고, TestFlight나 정식 배포 권한은 포함되지 않습니다. [Apple 계정 종류와 무료 Personal Team 제한](https://developer.apple.com/help/account/basics/about-your-developer-account/)
- 따라서 지인마다 무료 Apple 계정과 본인 컴퓨터가 필요하고, 앱을 계속 쓰려면 대략 7일마다 다시 설치해야 합니다. 이는 웹 링크만 전달하는 영구 설치 방식이 아닙니다.

## 준비물

1. **전달받은 BandMixer `.ipa` 파일**
   - 파일 버전과 지원 iOS 버전은 전달받은 IPA에 따라 다릅니다. 저장소에서 확인한 0.1.12 (build 13) 테스트 IPA를 쓰는 경우 최소 iOS 18.0이 필요합니다. 다른 IPA를 받으면 그 파일의 버전과 최소 OS를 다시 확인하세요. [설치 파일 검증 기록](VALIDATION.md)
2. **Windows PC와 iTunes**
   - 아래 단계는 Windows 기준입니다. iLoader는 macOS 데스크톱판도 지원하며, 공식 사이트 기준 macOS는 별도 연결 구성요소가 필요하지 않습니다. Windows에서는 iTunes가 필요합니다. [Apple 지원 페이지](https://support.apple.com/en-us/118290)를 통해 설치하세요.
3. **데이터 전송이 가능한 USB 케이블**
4. **본인의 Apple 계정과 2단계 인증 수단**
5. **최신 안정 버전 iLoader 데스크톱 앱**
   - [공식 다운로드 페이지](https://iloader.app/)의 Windows 설치 파일을 사용합니다. 검색 광고나 제3자 다운로드 사이트에서 받지 마세요.

## 1. Apple 개발자 무료 등록

1. [Apple Developer 등록 페이지](https://developer.apple.com/register/)를 엽니다.
2. 본인의 Apple 계정으로 로그인합니다.
3. Apple Developer Agreement에 동의해 무료 등록을 마칩니다. 유료 Apple Developer Program 가입은 필요하지 않습니다.
4. 계정 암호와 2단계 인증 코드는 지인이나 IPA 제공자에게 보내지 않습니다.

무료 계정의 앱 ID·기기 등록과 개발용 서명은 사용자의 Apple 계정에 연결됩니다. iLoader는 이 과정을 자동화해 IPA에 서명합니다. [iLoader 작동 방식](https://iloader.app/)

## 2. iLoader와 iPhone/iPad 연결

1. PC에 iTunes와 공식 iLoader 데스크톱 앱을 설치합니다.
2. iPhone/iPad를 잠금 해제한 상태로 데이터 USB 케이블에 연결합니다.
3. 기기에 **“이 컴퓨터를 신뢰하겠습니까?”**가 뜨면, 본인이 신뢰하는 PC일 때만 **신뢰**를 누르고 기기 암호를 입력합니다. 신뢰한 컴퓨터는 기기의 일부 데이터에 접근할 수 있으므로 공용 PC에서는 진행하지 마세요. [Apple의 컴퓨터 신뢰 안내](https://support.apple.com/en-us/109054)
4. iLoader를 실행해 본인의 Apple 계정으로 로그인하고, 요청되면 본인이 직접 2단계 인증을 완료합니다.
5. iLoader에서 **Import IPA** 또는 IPA 가져오기 동작을 선택하고 전달받은 `.ipa`를 지정합니다. 화면 문구는 설치한 버전에 따라 달라질 수 있습니다.
6. 서명과 설치가 완료될 때까지 USB 연결을 유지합니다.

## 3. 기기에서 처음 실행

1. 홈 화면에서 BandMixer를 실행합니다.
2. iOS가 개발자 앱을 신뢰하라고 표시하면 **설정 → 일반 → VPN 및 기기 관리**에서 본인의 개발자 앱 항목을 열어 신뢰합니다. 해당 메뉴나 안내가 나타나지 않으면 이 단계는 건너뜁니다.
3. **개발자 모드**를 요구하면 **설정 → 개인정보 보호 및 보안 → 개발자 모드**를 켜고, 재시동 뒤 화면의 확인 절차와 기기 암호 입력을 마칩니다. Apple은 로컬 설치 앱을 실행할 때 개발자 모드를 요구할 수 있다고 안내합니다. [Apple 개발자 모드 안내](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)
4. 앱이 열리면 정상 설치 여부를 확인합니다. 설치 성공만으로 모든 기능이 실기기에서 검증된 것은 아닙니다.

## 4. 7일 후 다시 설치

무료 Personal Team 프로파일은 7일 뒤 만료됩니다. 앱이 실행되지 않거나 프로파일 만료 안내가 나오면:

1. 같은 PC에서 같은 Apple 계정으로 iLoader를 실행합니다.
2. iPhone/iPad를 USB로 연결하고 잠금 해제 및 신뢰 상태를 확인합니다.
3. 같은 버전의 IPA를 다시 가져와 서명·설치합니다.
4. 앱을 먼저 삭제하지 마세요. BandMixer 곡과 설정은 기기의 앱 데이터에 저장되므로, 앱을 삭제하면 해당 데이터가 사라질 수 있습니다. 덮어 설치가 실패하면 삭제하기 전에 라이브러리 보존 방법을 확인하세요.

## 문제가 생길 때

| 증상 | 확인할 점 |
|---|---|
| iLoader에서 기기가 보이지 않음 | iTunes 설치, 데이터 케이블, 기기 잠금 해제, **이 컴퓨터 신뢰**를 확인하고 iLoader를 다시 실행합니다. |
| Apple 로그인/인증 오류 | 인터넷 연결과 2단계 인증을 확인합니다. 암호나 인증 코드를 다른 사람에게 전달하지 않습니다. |
| 설치 후 앱이 열리지 않음 | 개발자 모드와 개발자 앱 신뢰 안내를 확인하고, IPA의 최소 iOS 버전이 기기와 맞는지 확인합니다. |
| 7일 뒤 실행되지 않음 | 같은 Apple 계정과 IPA로 다시 서명·설치합니다. |
| App ID·기기·앱 수 제한 오류 | 무료 Personal Team의 10개 App ID, 3개 기기, 기기당 3개 앱 제한을 확인합니다. |

## 개인정보와 보안

- iLoader는 Apple 계정 로그인 정보를 직접 다루므로 신뢰하는 본인 PC에서만 사용하세요. iLoader 공식 FAQ도 계정 정보를 다루는 도구이므로 주의하라고 안내합니다.
- Apple 계정 암호, 2단계 인증 코드, 인증서 파일을 IPA 제공자에게 공유하지 마세요. 각 지인이 자신의 계정으로 직접 로그인합니다.
- IPA는 출처를 확인한 파일만 설치하세요. IPA를 웹이나 클라우드에 올리면 내려받기 링크가 생길 뿐, 서명·설치·7일 갱신이 자동으로 해결되지는 않습니다.

## 참고 링크

- [Apple Developer 무료 등록](https://developer.apple.com/register/)
- [Apple 무료 Personal Team 제한](https://developer.apple.com/help/account/basics/about-your-developer-account/)
- [iLoader 공식 사이트와 다운로드](https://iloader.app/)
- [iLoader GitHub 저장소와 사용 안내](https://github.com/nab138/iloader)
- [iLoader 최신 릴리스](https://github.com/nab138/iloader/releases/latest)
- [Apple 개발자 모드 안내](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)
- [Apple Windows 앱 및 iTunes 안내](https://support.apple.com/en-us/118290)

작성 기준: 2026-10-25. iLoader 화면과 Apple 계정 제한은 변경될 수 있으니 설치 전 공식 링크의 최신 안내를 확인하세요.
