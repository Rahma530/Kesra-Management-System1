// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReportContentPreview } from './ReportContentPreview';

const screenshotUrl = 'https://storage.example/report-assets/screenshot.png?signature=test';
const documentUrl = 'https://storage.example/report-assets/summary.pdf?signature=test';
const imageWithoutExtension = 'https://storage.example/report-assets/asset-3?signature=test';

function previewImage(link: HTMLElement) {
  const image = link.querySelector('img');
  expect(image).toBeInTheDocument();
  return image!;
}

describe('ReportContentPreview', () => {
  it.each(['', ' \n\t  '])('does not render a preview for blank content (%j)', (contentText) => {
    const { container } = render(<ReportContentPreview contentText={contentText} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders free-form lines as separate entries with automatic text direction', () => {
    render(<ReportContentPreview contentText={'تم تحديث الحملة\n\nReviewed delivery metrics'} />);

    expect(screen.getAllByText(/تم تحديث الحملة|Reviewed delivery metrics/).map((entry) => entry.textContent)).toEqual([
      'تم تحديث الحملة', 'Reviewed delivery metrics',
    ]);
    expect(screen.getByText('تم تحديث الحملة')).toHaveAttribute('dir', 'auto');
    expect(screen.getByText('Reviewed delivery metrics')).toHaveAttribute('dir', 'auto');
    expect(screen.queryByText('Final Report')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('renders entries under their recognized service and report section headings', () => {
    const contentText = [
      'Work logs (primary source)\nSEO\nUpdated keyword targets',
      'Social Media\nScheduled posts',
      'Context and observations\nDelivery stayed on track',
    ].join('\n\n');
    render(<ReportContentPreview contentText={contentText} />);

    for (const [heading, entry] of [
      ['SEO', 'Updated keyword targets'],
      ['Social Media', 'Scheduled posts'],
      ['Context and observations', 'Delivery stayed on track'],
    ]) {
      expect(within(screen.getByText(heading).parentElement!).getByText(entry)).toBeInTheDocument();
    }
    expect(screen.queryByText('Work logs (primary source)')).not.toBeInTheDocument();
  });

  it('shows the body without repeating the heading when a report has just one section', () => {
    render(<ReportContentPreview contentText={'Context and observations\nDelivery stayed on track'} />);

    expect(screen.getByText('Delivery stayed on track')).toBeInTheDocument();
    expect(screen.queryByText('Context and observations')).not.toBeInTheDocument();
  });

  it('moves an inline attachment URL into a thumbnail link without leaving it in the entry text', () => {
    const { container } = render(<ReportContentPreview contentText={`Reviewed ${screenshotUrl} with the client`} />);

    expect(screen.getByText('Reviewed with the client')).toBeInTheDocument();
    expect(container).not.toHaveTextContent(screenshotUrl);
    const link = screen.getByTitle('Open attachment');
    expect(link).toHaveAttribute('href', screenshotUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(previewImage(link)).toHaveAttribute('src', screenshotUrl);
  });

  it('groups URL-only lines with the preceding entry and preserves attachment order', () => {
    const { container } = render(
      <ReportContentPreview contentText={`First update\n${screenshotUrl}\n${documentUrl}\nSecond update`} />,
    );

    const first = within(screen.getByText('First update').parentElement!);
    const second = within(screen.getByText('Second update').parentElement!);
    expect(first.getAllByTitle('Open attachment').map((link) => link.getAttribute('href'))).toEqual([screenshotUrl, documentUrl]);
    expect(second.queryByTitle('Open attachment')).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent(screenshotUrl);
    expect(container).not.toHaveTextContent(documentUrl);
  });

  it('attempts image previews even when an attachment URL has no image extension', () => {
    render(<ReportContentPreview contentText={`New visual\n${imageWithoutExtension}`} />);

    const link = screen.getByTitle('Open attachment');
    expect(previewImage(link)).toHaveAttribute('src', imageWithoutExtension);
    expect(screen.queryByRole('link', { name: 'View attachment' })).not.toBeInTheDocument();
  });

  it('replaces only a failed image preview with a short link to the original attachment', () => {
    render(<ReportContentPreview contentText={`Report assets\n${documentUrl}\n${screenshotUrl}`} />);
    const [file, image] = screen.getAllByTitle('Open attachment');

    fireEvent.error(previewImage(file));

    const fallback = screen.getByRole('link', { name: 'View attachment' });
    expect(fallback).toHaveAttribute('href', documentUrl);
    expect(fallback).toHaveAttribute('target', '_blank');
    expect(fallback).toHaveAttribute('rel', 'noopener noreferrer');
    expect(fallback.querySelector('img')).toBeNull();
    expect(screen.getByTitle('Open attachment')).toBe(image);
    expect(previewImage(image)).toHaveAttribute('src', screenshotUrl);
  });

  it('reflects edited draft text and removes attachments no longer present', () => {
    const { rerender } = render(<ReportContentPreview contentText={`Old update\n${screenshotUrl}`} />);
    expect(screen.getByTitle('Open attachment')).toHaveAttribute('href', screenshotUrl);

    rerender(<ReportContentPreview contentText="Revised update" />);

    expect(screen.getByText('Revised update')).toBeInTheDocument();
    expect(screen.queryByText('Old update')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
