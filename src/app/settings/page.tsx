import { ErrorText, FieldHint, PageHeader, SuccessText } from "@/components/ui";
import { getDispatchSettings } from "@/lib/settings";
import { updateDispatchSettings } from "./actions";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const params = await searchParams;
  const settings = await getDispatchSettings();

  return (
    <div>
      <PageHeader
        title="배차 기준"
        description="PLT 환산 중량과 비용 산정 방식을 운영 중에 조정합니다."
      />
      <ErrorText message={params.error} />
      <SuccessText message={params.ok} />

      <form action={updateDispatchSettings} className="card mb-4 p-4">
        <h2 className="mb-3 text-base font-bold">중량·비용</h2>
        <div className="grid-form">
          <div className="field">
            <label htmlFor="kgPerPallet">1PLT당 kg *</label>
            <input
              id="kgPerPallet"
              className="input"
              name="kgPerPallet"
              inputMode="decimal"
              defaultValue={settings.kgPerPallet}
              required
            />
            <FieldHint>엑셀에 PLT가 없고 중량만 있을 때 환산에 씁니다. 기본 600.</FieldHint>
          </div>
          <div className="field">
            <label htmlFor="costMethod">비용 산정</label>
            <select
              id="costMethod"
              className="select"
              name="costMethod"
              defaultValue={settings.costMethod}
            >
              <option value="fixed">고정(차량 기준)</option>
              <option value="distance">거리 반영</option>
            </select>
            <FieldHint>배차 추천·시뮬레이션 비용 추정에 반영됩니다.</FieldHint>
          </div>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="kgPerPalletConfirmed"
            value="true"
            defaultChecked={settings.kgPerPalletConfirmed}
          />
          1PLT당 kg 기준을 현장 확인값으로 사용
        </label>
        <button className="btn btn-primary mt-4" type="submit">
          저장
        </button>
      </form>
    </div>
  );
}