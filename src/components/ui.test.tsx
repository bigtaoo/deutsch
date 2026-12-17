// 变更 100 / §12.30：三个公用控件 —— 分段（Segmented）、开关（Toggle）、图标按钮（IconButton）。
// 守的是「可及名字和 aria-pressed 不因为换了长相而丢」：页面上的测试和 e2e 都是按名字找按钮的，
// 以前那几处手写的开关各写各的，有的有 aria-pressed、有的没有。

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IconButton, Segmented, Toggle } from './ui';

afterEach(cleanup);

describe('Segmented', () => {
  const options = [
    { value: 'a', label: '盲听' },
    { value: 'b', label: '看文本' },
  ] as const;

  it('一组按钮，组有名字；当前那一档 aria-pressed=true，其它 false', () => {
    render(<Segmented label="听法" options={options} value="b" onChange={() => {}} />);
    const group = screen.getByRole('group', { name: '听法' });
    expect(group).toBeTruthy();
    expect(screen.getByRole('button', { name: '看文本' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '盲听' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('点别的档才回调；点已经在的那一档什么都不发生（不让「重新开始」白跑一次）', () => {
    const onChange = vi.fn();
    render(<Segmented label="听法" options={options} value="a" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '盲听' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '看文本' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('数字值也行（变速）；disabled 时整组点不动', () => {
    const onChange = vi.fn();
    render(
      <Segmented<number>
        label="变速"
        options={[
          { value: 0.85, label: '0.85×' },
          { value: 1, label: '1×' },
        ]}
        value={1}
        disabled
        onChange={onChange}
      />,
    );
    const slow = screen.getByRole('button', { name: '0.85×' });
    expect(slow).toBeDisabled();
    fireEvent.click(slow);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Toggle', () => {
  it('字不随状态变；开没开只看 aria-pressed，点一下回调取反的值', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Toggle on={false} onChange={onChange}>
        跟随播放
      </Toggle>,
    );
    const btn = screen.getByRole('button', { name: '跟随播放' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(btn);
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(
      <Toggle on onChange={onChange}>
        跟随播放
      </Toggle>,
    );
    expect(screen.getByRole('button', { name: '跟随播放' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '跟随播放' }));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });
});

describe('IconButton', () => {
  it('只有图标：可及名字来自 label，悬停提示默认也是它', () => {
    render(
      <IconButton label="上一句" onClick={() => {}}>
        <svg aria-hidden />
      </IconButton>,
    );
    const btn = screen.getByRole('button', { name: '上一句' });
    expect(btn).toHaveAttribute('title', '上一句');
    expect(btn).toHaveAttribute('type', 'button');
  });

  it('给了 title 就用 title（播放键上挂的是「为什么现在不能播」）', () => {
    render(
      <IconButton label="播放" title="音频还没加载" disabled>
        <svg aria-hidden />
      </IconButton>,
    );
    const btn = screen.getByRole('button', { name: '播放' });
    expect(btn).toHaveAttribute('title', '音频还没加载');
    expect(btn).toBeDisabled();
  });
});
