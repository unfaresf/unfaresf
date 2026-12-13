import type { ReportPostSchema } from "~/components/report-form.vue";

export const useReportSubmit = () => {
  const toast = useToast();
  const { $api } = useNuxtApp();
  const submitting = ref(false);

  async function onSubmit(report?: ReportPostSchema) {
    submitting.value = true;
    try {
      await $api("/api/reports", {
        method: "POST",
        body: report,
      });
      toast.add({
        color: "success",
        title: "Report successful",
      });
      await navigateTo("/thank-you");
    } catch (err: any) {
      toast.add({
        color: "error",
        title: "Error submitting report",
        description: err.message,
      });
    } finally {
      submitting.value = false;
    }
  }

  return { submitting, onSubmit };
};
