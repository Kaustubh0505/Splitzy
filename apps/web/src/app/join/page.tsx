import { SplitzyApp } from "@/components/splitzy-app";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return <SplitzyApp joinToken={token} />;
}
