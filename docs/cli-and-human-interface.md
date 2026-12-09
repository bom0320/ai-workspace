# CLI and Human Interface

## Organization 실행

`pnpm dev`는 대화형 Goal 입력을 시작한다. Repository와 목표, 제약, 분석할 추적 파일을 입력하고 실제 터미널의
Goal Submission 화면에서 제출한다. 처음 실행하는 저장소는 이 제출로 초기 Governance를 준비한다. 유효한 기존 정책과
위임은 제출 범위 안에 있을 때 재사용한다. 위임이 만료·철회되었거나 기존 범위가 더 넓으면 명시적인 운영자 조치가 필요하다.

```sh
pnpm dev organization --repo /path/to/repository --goal "README의 설치 절차를 검토" --analysis-path README.md
```

`--analysis-path`, `--constraint`, `--share-path`는 반복할 수 있다. 공유 경로는 제출할 읽기 범위 안에 있어야 한다.
기본 실행은 읽기 전용이다. `--allow-write-proposal`은 확인한 추적 파일에 대해 향후 수정 위임을 제안할 수 있는 상한이며,
실제 권한은 Direction Approval 이후 발급된다. 개별 Phase API 호출자는 유효한 정책과 신뢰할 수 있는 Human 확인을 준비한다.

## 정상 실행의 판단 시점

| 시점 | Human이 보는 내용 | 검증 경계 |
| --- | --- | --- |
| Goal Submission | 저장소, Goal, 제약, 분석·공유 파일, 수정 제안 가능 여부 | 현재 HEAD·정책·제출 입력을 Binding에 결합한다. 일회용 Receipt 검증 후 누락된 초기 설정을 기록한다. |
| Direction Approval | 해결 방향, 근거, Trade-off, 위험, 접근 범위, 실행 예산, 유효 기간 | 한 선택으로 Action과 Receipt를 결합한다. Governance가 현재 방향·정책·위임을 검증한다. |
| Final Review | Executive Report 요약, 충족 여부, 통합·검증, 변경 파일, 위험과 한계 | 한 선택으로 수용·거부·보류를 기록한다. 전체 보고서·Evidence·Patch 열람은 선택적으로 제공한다. |

CLI는 Clack 0.11의 `text`, `select`, `intro`, `outro`, `log`, `spinner`, `isCancel`을 비승인 UI에 사용한다.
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

기존 기록은 Ledger에 유지된다. Staffing Proposal의 등록은 Phase A 자동 승인 경계를 통해 진행한다.
독립 Staffing 승인 명령과 개별 Worker 결과용 Review·Delivery·Cleanup CLI 도구는 제거했다. 통합 산출물에 대한
`runFinalResultDelivery()`는 별도의 Human 판단이 필요한 후속 Git 반영 경로다.

[Architecture](architecture.md) · [Workflow Architecture](workflow-architecture.md) ·
[실제 Human + Codex 검증 절차](organization-e2e-validation.md)
