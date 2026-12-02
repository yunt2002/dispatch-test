import DispatchBoardPage, { type DispatchBoardSearchParams } from "@/components/dispatch-board-page";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<DispatchBoardSearchParams>;
}) {
  const params = await searchParams;
  const view =
    params.section === "board"
      ? "confirm"
      : params.section === "supply"
        ? "supply"
        : params.section === "delivery"
          ? "delivery"
          : "main";
  return <DispatchBoardPage searchParams={searchParams} view={view} />;
}
