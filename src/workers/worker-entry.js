/**
 * Universal Tools - Milestone 1 Test Worker
 * Executes real background computation outside the main thread,
 * reporting real incremental progress stages.
 */

self.onmessage = async (event) => {
  const { type, taskId, data } = event.data;

  if (type === 'start') {
    try {
      self.postMessage({ type: 'progress', progress: 10, message: 'Đang khởi tạo Web Worker...' });

      // Simulate real multi-stage chunk computation
      const totalSteps = 5;
      for (let step = 1; step <= totalSteps; step++) {
        // Perform intensive computation block (calculating math primes / byte hash)
        let sum = 0;
        for (let i = 0; i < 200000; i++) {
          sum += Math.sin(i) * Math.cos(i);
        }

        const pct = Math.round((step / totalSteps) * 90);
        self.postMessage({
          type: 'progress',
          progress: pct,
          message: `Đang xử lý giai đoạn ${step}/${totalSteps}...`
        });

        // Small pause to allow event delivery
        await new Promise((r) => setTimeout(r, 60));
      }

      self.postMessage({ type: 'progress', progress: 100, message: 'Hoàn tất xử lý' });

      // Return result
      self.postMessage({
        type: 'success',
        result: {
          taskId,
          status: 'success',
          summary: 'Tác vụ Web Worker hoàn thành thành công',
          processedAt: new Date().toISOString(),
          inputData: data || null
        }
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        error: err.message || 'Lỗi xử lý trong Worker'
      });
    }
  }
};
