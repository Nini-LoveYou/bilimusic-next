// From Uiverse.io by KSAplay - https://uiverse.io/KSAplay/smart-bobcat-50
// MIT License, Copyright (c) KSAplay (Kenny)

interface LikeHeartProps {
  liked: boolean;
  /**
   * 弹跳脉冲：每次增加都会重挂 <svg>，重播模板的 400ms 弹跳；0 表示尚未触发，不播。
   * 模板的 checkbox 选中态由项目的 liked 状态代替：未喜欢为描边，喜欢为实心。
   * 描边 / 填充统一用 currentColor，跟随各按钮现有的配色与主题。
   */
  pulse?: number;
}

export function LikeHeart({ liked, pulse = 0 }: LikeHeartProps) {
  return (
    <span
      className={`like-heart${liked ? " is-liked" : ""}${pulse > 0 ? " is-pulsing" : ""}`}
      aria-hidden="true"
    >
      <svg key={pulse} viewBox="0 0 256 256">
        <rect fill="none" height="256" width="256" />
        <path
          d="M224.6,51.9a59.5,59.5,0,0,0-43-19.9,60.5,60.5,0,0,0-44,17.6L128,59.1l-7.5-7.4C97.2,28.3,59.2,26.3,35.9,47.4a59.9,59.9,0,0,0-2.3,87l83.1,83.1a15.9,15.9,0,0,0,22.6,0l81-81C243.7,113.2,245.6,75.2,224.6,51.9Z"
          strokeWidth="20px"
          stroke="currentColor"
          fill="none"
        />
      </svg>
    </span>
  );
}
