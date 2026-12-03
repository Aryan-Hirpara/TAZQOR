import { Suspense } from "react";
import { OrderForm } from "@/components/orders/OrderForm";

export default async function EditOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <Suspense
      fallback={
        <div className="p-10 text-center text-xs text-neutral-500">
          Loading order editor...
        </div>
      }
    >
      <OrderForm orderId={id} />
    </Suspense>
  );
}
