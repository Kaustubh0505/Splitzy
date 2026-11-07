import { SplitzyApp } from "@/components/splitzy-app";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { view } = await searchParams;
  return (
    <SplitzyApp
      initialNav={
        view === "groups"
          ? "Groups"
          : view === "activity"
            ? "Activity"
            : "Overview"
      }
    />
  );
}
