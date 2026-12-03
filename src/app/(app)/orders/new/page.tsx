import { Suspense } from "react";
import { OrderForm } from "@/components/orders/OrderForm";

export default function NewOrderPage() {
  return (
    <Suspense
      fallback={
        <div className="p-10 text-center text-xs text-neutral-500">
          Loading order form...
        </div>
      }
    >
      <OrderForm />
    </Suspense>
  );
}
