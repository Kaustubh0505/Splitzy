import { SplitzyApp } from "@/components/splitzy-app";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <SplitzyApp groupId={id} />;
}
