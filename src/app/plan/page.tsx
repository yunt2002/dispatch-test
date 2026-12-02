import { ScheduleRegisterPanel } from "@/components/schedule-register-panel";
import {
  Alert,
  ErrorText,
  NavButton,
  NoticeText,
  PageHeader,
  SuccessText,
} from "@/components/ui";
import { calendarDateFromLocalDate } from "@/lib/calendar-date";

export default async function PlanUploadPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string; notice?: string; date?: string }>;
}) {
  const params = await searchParams;
  const boardDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : calendarDateFromLocalDate(new Date());

  return (
    <div>
      <PageHeader
        title="Excel 처음 가져오기"
        description="홈의 새 납품 등록과 같은 화면입니다. 기본은 납품예상 일정표·파일 전체 범위로, 예전 일정표를 한 번에 넣을 때 씁니다."
        actions={<NavButton href="/" primary>일정 · 배차로</NavButton>}
      />
      <ErrorText message={params.error} />
      <SuccessText message={params.ok} />
      <NoticeText message={params.notice} />

      <Alert variant="info" title="쓰는 방법">
        홈과 동일한 등록입니다. 여기서는 납품예상·파일 전체가 기본이고, 일상은 홈에서 보드
        날짜 기준으로 등록하면 됩니다. 엑셀에서 올린 신청 건만 교체되며 확정·완료·취소와
        수동으로 고친 건은 남습니다.
      </Alert>

      <ScheduleRegisterPanel
        active
        date={boardDate}
        defaultDateScope="all"
        defaultMode="excel"
        variant="page"
      />
    </div>
  );
}
