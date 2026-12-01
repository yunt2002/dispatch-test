import DispatchBoardPage, { type DispatchBoardSearchParams } from "@/components/dispatch-board-page";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<DispatchBoardSearchParams>;
}) {
  const params = await searchParams;
  const view = params.section === "board" ? "confirm" : "request";
  return <DispatchBoardPage searchParams={searchParams} view={view} />;
}
