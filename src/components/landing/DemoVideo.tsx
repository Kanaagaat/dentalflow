import styles from "./Landing.module.css"

// TODO: заменить плейсхолдер на <video> или встроенный плеер, когда будет
// готова запись экрана DentalFlow.
export function DemoVideo() {
  return (
    <div className={styles.videoFrame}>
      <div className={styles.videoInner}>
        <div>
          <div className={styles.playButton}>
            <span className={styles.playTriangle} />
          </div>
          <div className={styles.videoCaption}>запись экрана DentalFlow · скоро</div>
        </div>
      </div>
    </div>
  )
}
