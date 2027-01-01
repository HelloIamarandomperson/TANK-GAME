package io.github.tanktactics;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Android runs this every 15 minutes or so while turn alerts are on, also with the app closed. */
public class TurnJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters job) {
        new Thread(() -> {
            Turns.checkAll(getApplicationContext());
            jobFinished(job, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) { return false; }
}
