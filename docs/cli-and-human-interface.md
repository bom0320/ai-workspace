# CLI and Human Interface

## Organization 실행

`pnpm dev`는 대화형 Goal 입력을 시작한다. Human은 Repository, Goal, 제약과 초기 읽기 상한을 확인한다.
신규 저장소는 확인된 Commit에서 안전한 최상위 디렉터리와 루트 직속 추적 일반 파일을 상한으로 구성한다.
CEO Staffing은 해당 범위 안에서 실제 분석 파일을 선택한다. 유효한 기존 정책과 위임은 그대로 재사용한다.
명시한 제한이 기존 정책보다 좁거나 정책·위임이 만료·철회되었다면 Governance 관리에서 조치해야 한다.

```sh
pnpm dev organization --repo /path/to/repository --goal "반복되는 데이터 요청의 원인 분석"
```

`--analysis-path <file-or-directory>`로 초기 읽기 상한을 좁힐 수 있다. `--analysis-path`와 `--constraint`는
반복할 수 있다. CEO는 분석 후 Review에 필요한 파일·디렉터리 공유 범위를 제안하며, Human은 기존
Direction Approval에서 실행 위임과 함께 확인한다. `--share-path <file>`은 선택적 추가 제한으로 반복할 수 있다.
지정하면 승인된 공유 범위와의 교집합만 전달한다. 기존 위임에 공유 범위가 없으면 기존 방식대로 명시한
정확한 추적 파일 목록만 읽기 권한 안에서 사용할 수 있다. 승인 범위와 별도 파일 지정이 모두 없으면
파일 근거는 공유되지 않는다.

File Tree의 기본 128개 한도는 CEO에게 표시하는 파일·디렉터리 목록에 적용한다. 전체 목록이 한도를
넘으면 초기 개요와 추가 탐색 페이지를 사용한다. Git Snapshot 파일 목록의 8 MiB 출력 제한은 계속 적용된다.

Phase A 분석은 읽기 전용이다. Human은 Goal Submission에서 실행 방식을 고르는 대신 제안 가능한 권한
상한을 확인한다. 신규 Execution System Policy의 쓰기 제안 상한은 확인된 Commit에서 읽기 상한 안에 있고
기존 경로 검증을 통과한 추적 일반 파일의 정확한 경로다. Worktree용 Git 검증을 통과해야 이 정책을
초기화할 수 있다. 새 파일이나 디렉터리 쓰기 상한은 기존 Governance 관리에서 명시적으로 설정한다.
유효한 기존 실행 정책은 원본 그대로 사용한다. 조직이 분석 후 필요한 범위를 제안하고, 실제 실행 위임은
Direction Approval에서 Human이 승인한 뒤 발급된다.

Governance Approval은 새 정책이나 위임 발급이 필요할 때 자동 분석 위임의 초기·전체 호출 상한과 유효기간을 표시한다. 신규 위임은 Repository
Staffing Policy의 분석 상한을 사용하며, Human 승인 후 발급 시점부터 24시간 유효하다. 기존 위임은
승인된 예산과 만료 시각을 유지한다.

## 정상 실행의 판단 시점

| 시점 | Human이 보는 내용 | 검증 경계 |
| --- | --- | --- |
| Governance Approval (필요 시) | 저장소, Goal, 제약, 제안된 정책 범위와 분석 위임 조건 | 현재 HEAD·정책·제출 입력을 Binding에 결합한다. Receipt 검증 후 누락된 초기 설정 또는 승인된 위임 갱신을 기록한다. |
| Direction Approval | 해결 방향, 근거, Trade-off, 위험, 접근 범위와 CEO가 제안한 실행 예약 상한·실행당 제한 시간·위임 기간 | 한 선택으로 Action과 Receipt를 결합한다. Governance가 현재 방향·정책·위임을 검증한다. |
| Final Review | Executive Report 요약, 충족 여부, 통합·검증, 변경 파일, 위험과 한계 | 한 선택으로 수용·거부·보류를 기록한다. 전체 보고서·Evidence·Patch 열람은 선택적으로 제공한다. |

CLI는 Clack 0.11의 `text`, `intro`, `outro`, `log`, `spinner`, `isCancel`을 비승인 UI에 사용한다.
이 버전의 Prompt는 호출별 controlling-terminal 스트림을 지정할 수 없어 승인 메뉴는 `/dev/tty`에서 번호 선택을 받는다.
UUID는 내부에서 관리한다. 선택 시 발급한 Receipt는 동일 프로세스의 콜백으로 한 번만 전달하며 Resume 및 State에는
Action만 들어간다. 제어 문자는 표시 전에 이스케이프한다. Revision은 피드백 입력을 추가할 수 있다. 취소·보류 후
프로세스 재시작 복구는 제공하지 않는다.

진행 표시는 실제 Graph Task 이벤트를 사용한다. 종료 화면은 실행 종료 상태, 목표 달성, Human 수용, 경과 시간 및
두 Review에 든 시간을 구분한다. `--deliver`를 요청하면 수용 이후에만 별도 Git 반영 결과를 표시한다. 종료 코드 0은
검토상 목표 충족 및 수용, 2는 미충족·불확실·보류 등, 1은 CLI 오류 또는 요청한 Git 반영의 실패·차단을 뜻한다.

## Governance 관리

다음 명령은 명시적인 운영 정책 변경과 철회를 위한 접점이다. 정책 JSON 입력은 대상 저장소 밖에 보관한다.

```sh
pnpm dev governance status /path/to/repository
pnpm dev governance setup /path/to/system-policy.json
pnpm dev governance delegate /path/to/repository /path/to/delegation-policy.json
pnpm dev governance setup-execution /path/to/repository /path/to/execution-policy.json
pnpm dev governance revoke /path/to/repository
```

공통 Organization 기본값은 누락된 Repository Policy에 적용한다. 정책 등록과 기존 정책의 현재 사용은
Organization 상한을 준수해야 한다. 상한에 맞지 않는 기존 정책은 원래 기록을 유지하며 현재 사용이
차단된다. 필요한 정책 변경은 기존 Governance 명령을 통해 승인한다. 유효한 정책과 위임이 있으면
Goal 제출 후 Phase A로 진입한다. 만료된 현재 위임은 기존 범위와 예산으로 갱신 승인을 요청한다. Repository의 `AGENTS.md`와 `package.json`은 기존
Discovery가 승인된 범위에서 읽는 개발 Context다. 해당 파일은 권한 설정을 구성하는 입력에 포함되지 않는다.

기존 기록은 Ledger에 유지된다. Staffing Proposal의 등록은 Phase A 자동 승인 경계를 통해 진행한다.
독립 Staffing 승인 명령과 개별 Worker 결과용 Review·Delivery·Cleanup CLI 도구는 제거했다. 통합 산출물에 대한
`runFinalResultDelivery()`는 별도의 Human 판단이 필요한 후속 Git 반영 경로다.

[Architecture](architecture.md) · [Workflow Architecture](workflow-architecture.md) ·
[실제 Human + Codex 검증 절차](organization-e2e-validation.md)
